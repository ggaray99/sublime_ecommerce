/**
 * The brand logo travels inside each email (a "cid:" image): mail clients cannot
 * fetch it from staging, which asks for a password, nor from a closed store.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const LOGO_CID = "sublime-logo";

let content: string | null | undefined;

/** The logo as base64, read once; null when the file is not there (the email goes without it). */
function logoContent(): string | null {
  if (content === undefined) {
    try {
      content = readFileSync(join(process.cwd(), "public", "brand", "sublime-logo.png")).toString("base64");
    } catch {
      content = null;
    }
  }
  return content;
}

/** The attachments an email's HTML needs; undefined when it shows no logo. */
export function logoAttachments(html: string) {
  const logo = html.includes(`cid:${LOGO_CID}`) ? logoContent() : null;
  return logo ? [{ filename: "sublime.png", content: logo, content_id: LOGO_CID, content_type: "image/png" }] : undefined;
}
