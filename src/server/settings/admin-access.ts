/** Removing panel access (scripts/admin-grant.mjs --revoke). */
import type { QueryFn } from "../db/client.ts";

export class AdminAccessError extends Error {}

/** Takes the panel away from an email; the account itself stays. The last owner is never removed. */
export async function revokeAdmin(sql: QueryFn, email: string, revokedBy: string): Promise<void> {
  const address = email.trim().toLowerCase();
  const [row] = (await sql.query(
    // The owner rows are locked first, so two revocations cannot both remove "the other" owner.
    `WITH owners AS (SELECT auth_user_id FROM admin_users WHERE role = 'owner' ORDER BY auth_user_id FOR UPDATE),
     target AS (SELECT auth_user_id, role FROM admin_users WHERE lower(email) = $1),
     removed AS (
       DELETE FROM admin_users a USING target t
       WHERE a.auth_user_id = t.auth_user_id AND (t.role <> 'owner' OR EXISTS (SELECT 1 FROM owners o WHERE o.auth_user_id <> t.auth_user_id))
       RETURNING a.auth_user_id, a.email, a.role
     ),
     logged AS (
       INSERT INTO audit_logs (actor_auth_user_id, actor_email, action, entity, entity_id, changes)
       SELECT 'script', $2, 'admin.revoke', 'admin', auth_user_id, jsonb_build_object('email', email, 'role', role) FROM removed
     )
     SELECT (SELECT count(*) FROM target)::int AS found, (SELECT count(*) FROM removed)::int AS removed`,
    [address, revokedBy],
  )) as { found: number; removed: number }[];
  if (!row.found) throw new AdminAccessError(`${address} no tiene acceso al panel.`);
  if (!row.removed) throw new AdminAccessError(`${address} es el único owner: asigná otro owner antes de quitarlo.`);
}
