/**
 * The server accepts large request bodies because of design uploads
 * (next.config.ts), so everything else keeps the smaller ceiling here.
 * It reads the declared length; each upload validator still checks the bytes.
 */
export const PUBLIC_BODY_MAX_BYTES = 16 * 1024 * 1024;

export function bodyTooLarge(pathname: string, contentLength: string | null, hasSession: boolean): boolean {
  if (!(Number(contentLength ?? 0) > PUBLIC_BODY_MAX_BYTES)) return false;
  return !(hasSession && /^\/admin(\/|$)/.test(pathname));
}
