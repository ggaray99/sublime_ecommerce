// Send queue order (odd/tasks/launch-readiness.md, T9; L13 advisory): a large
// announcement must not delay account or order mail (PGlite).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { createEmailLog } from "../src/server/email/log.ts";

describe("email queue priority (PGlite)", () => {
  let db;
  let log;

  before(async () => {
    db = new PGlite();
    for (const name of readdirSync(join("db", "migrations")).filter((n) => n.endsWith(".sql")).sort()) await db.exec(readFileSync(join("db", "migrations", name), "utf8"));
    log = createEmailLog({ query: async (text, params) => (await db.query(text, params)).rows });
  });
  after(() => db.close());

  it("takes account and transactional mail before marketing queued earlier, each oldest first", async () => {
    const add = (dedupKey, category) =>
      log.add({ dedupKey, category, kind: "test.message", recipient: "ana@example.com", recipientName: "Ana", maxAgeHours: 1 });
    await add("news-1", "marketing");
    await add("news-2", "marketing");
    await add("order-1", "transactional");
    await add("account-1", "account");
    await add("order-2", "transactional");
    const taken = [];
    for (let message = await log.claim(); message; message = await log.claim()) taken.push(message.dedupKey);
    assert.deepEqual(taken, ["order-1", "account-1", "order-2", "news-1", "news-2"]);
  });
});
