import type { QueryFn } from "../db/client.ts";

/** Read from the database: the session cookie may be up to 5 minutes behind a verification. */
export async function isEmailVerified(sql: QueryFn, authUserId: string): Promise<boolean> {
  const [row] = (await sql.query("SELECT email_verified FROM auth_users WHERE id = $1", [authUserId])) as { email_verified: boolean }[];
  return row?.email_verified ?? false;
}
