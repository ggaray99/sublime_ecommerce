/** One layout for every email: HTML for mail clients and a plain text twin. */
import { LOGO_CID } from "./logo.ts";

export type EmailBlock =
  | { text: string }
  | { items: string[] }
  | { details: [label: string, value: string][] }
  | { button: { label: string; url: string } }
  | { note: string };

export type EmailContent = { heading: string; blocks: EmailBlock[]; footer: string; unsubscribeUrl?: string };

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ESCAPES[char]);

const paragraph = (text: string, style = "margin:0 0 16px") => `<p style="${style}">${escapeHtml(text).replace(/\n/g, "<br>")}</p>`;

function blockHtml(block: EmailBlock): string {
  if ("text" in block) return paragraph(block.text);
  if ("note" in block) return paragraph(block.note, "margin:0 0 16px;font-size:13px;color:#5c5c5c");
  if ("items" in block) return `<ul style="margin:0 0 16px;padding-left:20px">${block.items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`;
  if ("details" in block) {
    return block.details.map(([label, value]) => paragraph(`${label}: ${value}`, "margin:0 0 4px")).join("") + '<div style="height:12px"></div>';
  }
  const url = escapeHtml(block.button.url);
  return (
    `<p style="margin:0 0 16px"><a href="${url}" style="display:inline-block;background:#111111;color:#ffffff;padding:12px 20px;border-radius:6px;text-decoration:none;font-weight:bold">${escapeHtml(block.button.label)}</a></p>` +
    `<p style="margin:0 0 16px;font-size:12px;color:#5c5c5c;word-break:break-all">Si el botón no funciona, copiá este enlace: ${url}</p>`
  );
}

function blockText(block: EmailBlock): string {
  if ("text" in block) return block.text;
  if ("note" in block) return block.note;
  if ("items" in block) return block.items.map((item) => `- ${item}`).join("\n");
  if ("details" in block) return block.details.map(([label, value]) => `${label}: ${value}`).join("\n");
  return `${block.button.label}: ${block.button.url}`;
}

export function renderEmail(content: EmailContent): { html: string; text: string } {
  const unsubscribe = content.unsubscribeUrl;
  const html = `<!doctype html>
<html lang="es-AR">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(content.heading)}</title></head>
<body style="margin:0;background:#f2f2f0;color:#111111;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5">
<div style="max-width:560px;margin:0 auto;padding:24px 16px">
<p style="margin:0 0 12px"><img src="cid:${LOGO_CID}" width="160" height="45" alt="Sublime" style="display:block;border:0;font-weight:bold;letter-spacing:2px"></p>
<div style="background:#ffffff;border-radius:10px;padding:24px">
<h1 style="margin:0 0 16px;font-size:20px;line-height:1.3">${escapeHtml(content.heading)}</h1>
${content.blocks.map(blockHtml).join("\n")}
</div>
<p style="margin:16px 0 0;font-size:12px;color:#5c5c5c">${escapeHtml(content.footer)}${
    unsubscribe ? ` <a href="${escapeHtml(unsubscribe)}" style="color:#5c5c5c">Darme de baja</a>` : ""
  }</p>
</div>
</body>
</html>`;
  const text = [content.heading, ...content.blocks.map(blockText), "--", content.footer, ...(unsubscribe ? [`Darme de baja: ${unsubscribe}`] : [])].join("\n\n");
  return { html, text };
}
