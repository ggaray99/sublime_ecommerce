import { AdminDataError, type Admin } from "../admin/repository.ts";
import type { QueryFn } from "../db/client.ts";

/*
 * Internal notes on a customer account. Staff only: nothing in the store or in
 * Mi cuenta reads this table. Every change is audited in the same statement; the
 * note text is not copied into audit_logs, so deleting a note removes it.
 */

export const MAX_NOTE_LENGTH = 2000;

export type CustomerNote = { id: string; authorEmail: string; body: string; createdAt: Date };

type Row = { id: string; author_email: string; body: string; created_at: Date | string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const missingNote = () => new AdminDataError("not_found", "La nota no existe.");

/** Audit insert for a statement whose CTE `changed` returns the note `id` and its `auth_user_id`. */
const log = (action: "customer.note_add" | "customer.note_delete", first: number) => `
  INSERT INTO audit_logs (actor_auth_user_id, actor_email, action, entity, entity_id, changes)
  SELECT $${first}, $${first + 1}, '${action}', 'customer', u.id,
         jsonb_build_object('noteId', n.id, 'name', COALESCE(NULLIF(c.full_name, ''), NULLIF(u.name, ''), u.email))
  FROM changed n
  JOIN auth_users u ON u.id = n.auth_user_id
  LEFT JOIN customers c ON c.auth_user_id = u.id
  RETURNING entity_id`;

export function createCustomerNotesRepository(sql: QueryFn) {
  return {
    /** Newest first. */
    async list(authUserId: string): Promise<CustomerNote[]> {
      const rows = (await sql.query(
        "SELECT id, author_email, body, created_at FROM customer_notes WHERE auth_user_id = $1 ORDER BY created_at DESC, id",
        [authUserId],
      )) as Row[];
      return rows.map((row) => ({ id: row.id, authorEmail: row.author_email, body: row.body, createdAt: new Date(row.created_at) }));
    },

    async add(actor: Admin, authUserId: string, text: string): Promise<void> {
      // A textarea submits CRLF; its maxlength counts each line break once.
      const body = text.replace(/\r\n?/g, "\n").trim();
      if (!body) throw new AdminDataError("conflict", "Escribí la nota.");
      // Code points, like length() in the table's check.
      if ([...body].length > MAX_NOTE_LENGTH) throw new AdminDataError("conflict", `La nota admite hasta ${MAX_NOTE_LENGTH} caracteres.`);
      const added = await sql.query(
        `WITH changed AS (
           INSERT INTO customer_notes (auth_user_id, author_auth_user_id, author_email, body)
           SELECT id, $2, $3, $4 FROM auth_users WHERE id = $1
           RETURNING id, auth_user_id
         )
         ${log("customer.note_add", 5)}`,
        [authUserId, actor.authUserId, actor.email, body, actor.authUserId, actor.email],
      );
      if (!added.length) throw new AdminDataError("not_found", "El cliente no existe.");
    },

    async remove(actor: Admin, authUserId: string, noteId: string): Promise<void> {
      if (!UUID.test(noteId)) throw missingNote();
      const removed = await sql.query(
        `WITH changed AS (DELETE FROM customer_notes WHERE id = $1 AND auth_user_id = $2 RETURNING id, auth_user_id)
         ${log("customer.note_delete", 3)}`,
        [noteId, authUserId, actor.authUserId, actor.email],
      );
      if (!removed.length) throw missingNote();
    },
  };
}

export type CustomerNotesRepository = ReturnType<typeof createCustomerNotesRepository>;
