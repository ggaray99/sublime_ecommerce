/** Validation of the recovery and password forms (sign-in and sign-up live in customers/validation). */
type Reader = { get(name: string): unknown };
type Parsed<T> = { ok: true; value: T } | { ok: false; errors: Partial<Record<keyof T, string>> };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function parseEmail(form: Reader): Parsed<{ email: string }> {
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  return EMAIL.test(email) ? { ok: true, value: { email } } : { ok: false, errors: { email: "Ingresá un email válido." } };
}

/** A new password typed twice (reset and change). */
export function parseNewPassword(form: Reader): Parsed<{ password: string; confirmation: string }> {
  const password = String(form.get("password") ?? "");
  const confirmation = String(form.get("confirmation") ?? "");
  const errors: { password?: string; confirmation?: string } = {};
  if (password.length < 8) errors.password = "La contraseña necesita al menos 8 caracteres.";
  else if (password.length > 128) errors.password = "La contraseña puede tener hasta 128 caracteres.";
  if (confirmation !== password) errors.confirmation = "Las contraseñas no coinciden.";
  return errors.password || errors.confirmation ? { ok: false, errors } : { ok: true, value: { password, confirmation } };
}
