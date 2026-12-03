// Internal customer notes (odd/tasks/launch-readiness.md S2) on PostgreSQL (PGlite).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { AdminDataError, createAdminRepository } from "../src/server/admin/repository.ts";
import { createCustomerAdminRepository } from "../src/server/customers/admin.ts";
import { createCustomerNotesRepository, MAX_NOTE_LENGTH } from "../src/server/customers/notes.ts";

const migrations = () =>
  readdirSync(join("db", "migrations"))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => readFileSync(join("db", "migrations", name), "utf8"));

const admin = { authUserId: "auth-admin", email: "admin@example.com", role: "owner" };
const editor = { authUserId: "auth-editor", email: "editor@example.com", role: "editor" };
const invalid = (pattern) => (error) => error instanceof AdminDataError && pattern.test(error.message);

describe("internal customer notes", () => {
  let db;
  let sql;
  let notes;

  const count = async (table) => (await db.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n;

  before(async () => {
    db = new PGlite();
    for (const text of migrations()) await db.exec(text);
    sql = { query: async (text, params) => (await db.query(text, params)).rows };
    notes = createCustomerNotesRepository(sql);
    // Ana opened Mi cuenta; Beto only signed up (no customers row).
    await db.query("INSERT INTO auth_users (id, name, email) VALUES ('u-Ana', 'Ana', 'ana@example.com'), ('u-Beto', 'Beto', 'beto@example.com')");
    await db.query("INSERT INTO customers (auth_user_id, email, full_name) VALUES ('u-Ana', 'ana@example.com', 'Ana Pérez')");
  });
  after(() => db.close());

  it("adds notes with author and timestamp, newest first, only on that account", async () => {
    const before = Date.now();
    await notes.add(admin, "u-Ana", "  Prefiere retirar por el local.\r\nLlamar antes.  ");
    await notes.add(editor, "u-Ana", "Segunda nota");
    await notes.add(admin, "u-Beto", "Nota de Beto, sin Mi cuenta");

    const ana = await notes.list("u-Ana");
    assert.deepEqual(
      ana.map((note) => [note.body, note.authorEmail]),
      [
        ["Segunda nota", "editor@example.com"],
        ["Prefiere retirar por el local.\nLlamar antes.", "admin@example.com"],
      ],
    );
    assert.ok(ana.every((note) => note.createdAt instanceof Date && note.createdAt.getTime() >= before - 60_000));
    assert.deepEqual((await notes.list("u-Beto")).map((note) => note.body), ["Nota de Beto, sin Mi cuenta"]);
    assert.deepEqual(await notes.list("u-nadie"), []);
  });

  it("refuses an empty or too long note and an unknown account, writing nothing", async () => {
    const before = [await count("customer_notes"), await count("audit_logs")];
    await assert.rejects(() => notes.add(admin, "u-Ana", " \r\n "), invalid(/Escribí la nota/));
    await assert.rejects(() => notes.add(admin, "u-Ana", "x".repeat(MAX_NOTE_LENGTH + 1)), invalid(/2000 caracteres/));
    await assert.rejects(() => notes.add(admin, "u-nadie", "Hola"), invalid(/El cliente no existe/));
    assert.deepEqual([await count("customer_notes"), await count("audit_logs")], before);
    await notes.add(admin, "u-Beto", "x".repeat(MAX_NOTE_LENGTH));
    assert.equal((await notes.list("u-Beto"))[0].body.length, MAX_NOTE_LENGTH);
  });

  it("deletes only a note of that account", async () => {
    const [note] = await notes.list("u-Ana");
    const before = [await count("customer_notes"), await count("audit_logs")];
    await assert.rejects(() => notes.remove(admin, "u-Beto", note.id), invalid(/La nota no existe/));
    await assert.rejects(() => notes.remove(admin, "u-Ana", "no-es-un-id"), invalid(/La nota no existe/));
    assert.deepEqual([await count("customer_notes"), await count("audit_logs")], before);

    await notes.remove(admin, "u-Ana", note.id);
    assert.deepEqual((await notes.list("u-Ana")).map((item) => item.body), ["Prefiere retirar por el local.\nLlamar antes."]);
    assert.equal(await count("customer_notes"), before[0] - 1);
    await assert.rejects(() => notes.remove(admin, "u-Ana", note.id), invalid(/La nota no existe/));
  });

  it("records every change in audit_logs, without copying the note text", async () => {
    const [kept] = await notes.list("u-Ana");
    await notes.add(editor, "u-Ana", "Texto privado");
    const [added] = await notes.list("u-Ana");
    await notes.remove(admin, "u-Ana", added.id);

    const rows = (await db.query("SELECT actor_email, action, entity, entity_id, changes FROM audit_logs ORDER BY id DESC LIMIT 2")).rows;
    assert.deepEqual(rows, [
      { actor_email: "admin@example.com", action: "customer.note_delete", entity: "customer", entity_id: "u-Ana", changes: { noteId: added.id, name: "Ana Pérez" } },
      { actor_email: "editor@example.com", action: "customer.note_add", entity: "customer", entity_id: "u-Ana", changes: { noteId: added.id, name: "Ana Pérez" } },
    ]);
    assert.ok(!JSON.stringify((await db.query("SELECT changes FROM audit_logs")).rows).includes("Texto privado"));
    assert.notEqual(kept.id, added.id);
  });

  it("shows the changes in Actividad › Clientes, linked to the profile", async () => {
    const entries = await createAdminRepository(sql).listActivity({ entity: "customer", limit: 5 });
    assert.equal(entries.length, 5);
    assert.ok(entries.every((entry) => entry.entity === "customer"));
    assert.equal(entries[0].href, "/admin/clientes/u-Ana");
    const source = readFileSync(join("src", "components", "admin", "shared.tsx"), "utf8");
    assert.match(source, /"customer\.note_add": "Nota interna agregada"/);
    assert.match(source, /"customer\.note_delete": "Nota interna eliminada"/);
    assert.match(source.slice(source.indexOf("export const AUDIT_AREAS"), source.indexOf("} as const;")), /\bcustomer: "Clientes",/);
  });

  it("leaves the customer's metrics as they were", async () => {
    const customers = createCustomerAdminRepository(sql);
    const before = await customers.get("u-Ana");
    await notes.add(admin, "u-Ana", "No cambia métricas");
    assert.deepEqual(await customers.get("u-Ana"), before);
  });

  it("is admin only: every action checks the admin, and nothing customer-facing reads the notes", () => {
    const actions = readFileSync(join("src", "app", "admin", "clientes", "actions.ts"), "utf8");
    const exported = actions.split(/^export async function /m).slice(1);
    assert.equal(exported.length, 2);
    for (const body of exported) assert.match(body, /^\w+\([^{]*\{\s*const admin = await requireAdmin\(\);/);

    const files = readdirSync("src", { recursive: true })
      .map((name) => String(name).replaceAll("\\", "/"))
      .filter((name) => /\.tsx?$/.test(name));
    const matching = (pattern) => files.filter((name) => pattern.test(readFileSync(join("src", name), "utf8"))).sort();
    assert.deepEqual(matching(/customer_notes/), ["server/customers/notes.ts"]);
    // The repository is reached only through the admin panel (and the session factory it uses).
    const readers = matching(/getCustomerNotesRepository|createCustomerNotesRepository|customers\/notes/);
    assert.ok(readers.length > 0);
    assert.deepEqual(
      readers.filter((name) => !/^(app\/admin\/clientes\/|components\/admin\/customers\/|server\/customers\/)/.test(name)),
      [],
    );
  });
});
