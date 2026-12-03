"use server";

import { APIError } from "better-auth/api";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { authErrorMessage } from "@/server/auth/errors";
import { parseEmail, parseNewPassword } from "@/server/auth/forms";
import { getAuth, getSessionUser } from "@/server/auth/server";
import { CustomerDataError } from "@/server/customers/repository";
import { accountsAvailable, getCurrentCustomer, getCustomerRepository } from "@/server/customers/session";
import { parseAddress, parseProfile, parseSignIn, parseSignUp } from "@/server/customers/validation";
import { emailDeliveryEnabled } from "@/server/email/session";
import { getMarketingRepository } from "@/server/marketing/session";

export type FormState = {
  error?: string;
  fields?: Record<string, string | undefined>;
  ok?: string;
  /** Non-secret values echoed back so a failed submit does not clear them. */
  values?: Record<string, string>;
};

const UNAVAILABLE: FormState = { error: "Las cuentas de cliente todavía no están habilitadas en este sitio." };

export async function signUpAction(_state: FormState, form: FormData): Promise<FormState> {
  if (!accountsAvailable()) return UNAVAILABLE;
  const marketing = form.get("marketing") === "on";
  const values = { name: String(form.get("name") ?? ""), email: String(form.get("email") ?? ""), marketing: marketing ? "on" : "" };
  const parsed = parseSignUp(form);
  if (!parsed.ok) return { fields: parsed.errors, values };
  let userId: string;
  try {
    userId = (await getAuth().api.signUpEmail({ body: parsed.value, headers: await headers() })).user.id;
  } catch (error) {
    return { error: authErrorMessage(authError(error), "sign-up"), values };
  }
  if (marketing) {
    // The account already exists: a failure here is not a failed sign-up (it can be chosen again in Mi cuenta).
    await getMarketingRepository()
      .setConsent(userId, true, "signup")
      .catch(() => console.error("[marketing] no se pudo guardar el consentimiento del registro"));
  }
  redirect("/cuenta");
}

export async function signInAction(_state: FormState, form: FormData): Promise<FormState> {
  if (!accountsAvailable()) return UNAVAILABLE;
  const values = { email: String(form.get("email") ?? "") };
  const parsed = parseSignIn(form);
  if (!parsed.ok) return { fields: parsed.errors, values };
  try {
    await getAuth().api.signInEmail({ body: parsed.value, headers: await headers() });
  } catch (error) {
    return { error: authErrorMessage(authError(error)), values };
  }
  redirect("/cuenta");
}

export async function signOutAction(): Promise<void> {
  if (accountsAvailable()) await getAuth().api.signOut({ headers: await headers() });
  redirect("/");
}

/** Better Auth throws APIError with a code (USER_ALREADY_EXISTS…) and an HTTP status. */
function authError(error: unknown) {
  if (error instanceof APIError) return { code: error.body?.code, status: error.statusCode };
  throw error;
}

const EMAILS_OFF = "El envío de emails todavía no está habilitado en este sitio, así que no podemos mandarte el enlace. Escribinos.";
/** The same answer whether the email has an account or not. */
const RESET_REQUESTED = "Si hay una cuenta con ese email, te enviamos un enlace para elegir una contraseña nueva. Vence en 1 hora: revisá también el correo no deseado.";
const LINK_DEAD = "El enlace venció o ya se usó. Pedí uno nuevo.";

export async function requestPasswordResetAction(_state: FormState, form: FormData): Promise<FormState> {
  if (!accountsAvailable()) return UNAVAILABLE;
  const values = { email: String(form.get("email") ?? "") };
  const parsed = parseEmail(form);
  if (!parsed.ok) return { fields: parsed.errors, values };
  if (!emailDeliveryEnabled()) return { error: EMAILS_OFF, values };
  try {
    await getAuth().api.requestPasswordReset({ body: parsed.value, headers: await headers() });
  } catch (error) {
    return { error: authErrorMessage(authError(error)), values };
  }
  return { ok: RESET_REQUESTED };
}

export async function resetPasswordAction(_state: FormState, form: FormData): Promise<FormState> {
  if (!accountsAvailable()) return UNAVAILABLE;
  const token = String(form.get("token") ?? "");
  const parsed = parseNewPassword(form);
  if (!parsed.ok) return { fields: parsed.errors };
  if (!token) return { error: LINK_DEAD };
  const requestHeaders = await headers();
  try {
    await getAuth().api.resetPassword({ body: { token, newPassword: parsed.value.password }, headers: requestHeaders });
  } catch (error) {
    const known = authError(error);
    return { error: known.code === "INVALID_TOKEN" ? LINK_DEAD : authErrorMessage(known) };
  }
  // Every session was revoked; this browser also drops its cookie.
  await getAuth().api.signOut({ headers: requestHeaders }).catch(() => undefined);
  redirect("/cuenta/ingresar?aviso=clave");
}

export async function verifyEmailAction(_state: FormState, form: FormData): Promise<FormState> {
  if (!accountsAvailable()) return UNAVAILABLE;
  const token = String(form.get("token") ?? "");
  if (!token) return { error: LINK_DEAD };
  try {
    await getAuth().api.verifyEmail({ query: { token }, headers: await headers() });
  } catch (error) {
    const known = authError(error);
    return { error: known.status === 429 ? authErrorMessage(known) : LINK_DEAD };
  }
  revalidatePath("/cuenta");
  return { ok: "Tu email quedó confirmado." };
}

export async function resendVerificationAction(): Promise<FormState> {
  if (!accountsAvailable()) return UNAVAILABLE;
  await requireCustomer();
  const user = await getSessionUser();
  if (!user) redirect("/cuenta/ingresar");
  if (!emailDeliveryEnabled()) return { error: "El envío de emails todavía no está habilitado en este sitio." };
  try {
    await getAuth().api.sendVerificationEmail({ body: { email: user.email }, headers: await headers() });
  } catch (error) {
    const known = authError(error);
    if (known.code === "EMAIL_ALREADY_VERIFIED") return { ok: "Tu email ya está confirmado." };
    return { error: authErrorMessage(known) };
  }
  return { ok: "Te enviamos un enlace de confirmación. Vence en 24 horas." };
}

export async function changePasswordAction(_state: FormState, form: FormData): Promise<FormState> {
  if (!accountsAvailable()) return UNAVAILABLE;
  await requireCustomer();
  const currentPassword = String(form.get("currentPassword") ?? "");
  const parsed = parseNewPassword(form);
  const missing = currentPassword ? undefined : "Ingresá tu contraseña actual.";
  if (!parsed.ok) return { fields: { ...parsed.errors, currentPassword: missing } };
  if (missing) return { fields: { currentPassword: missing } };
  try {
    await getAuth().api.changePassword({
      body: { currentPassword, newPassword: parsed.value.password, revokeOtherSessions: true },
      headers: await headers(),
    });
  } catch (error) {
    const known = authError(error);
    if (known.code === "INVALID_PASSWORD") return { fields: { currentPassword: "La contraseña actual no es correcta." } };
    return { error: authErrorMessage(known) };
  }
  return { ok: "Contraseña cambiada. Cerramos las sesiones de tus otros dispositivos." };
}

/** Every mutation re-resolves the customer from the session; ids from the form are only hints. */
async function requireCustomer() {
  const customer = await getCurrentCustomer();
  if (!customer) redirect("/cuenta/ingresar");
  return customer;
}

function dataError(error: unknown): FormState {
  if (error instanceof CustomerDataError) return { error: error.message };
  throw error;
}

export async function updateProfileAction(_state: FormState, form: FormData): Promise<FormState> {
  if (!accountsAvailable()) return UNAVAILABLE;
  const customer = await requireCustomer();
  const parsed = parseProfile(form);
  if (!parsed.ok) return { fields: parsed.errors };
  await getCustomerRepository().updateProfile(customer.id, parsed.value);
  revalidatePath("/cuenta");
  return { ok: "Datos guardados." };
}

export async function updateMarketingAction(_state: FormState, form: FormData): Promise<FormState> {
  if (!accountsAvailable()) return UNAVAILABLE;
  const customer = await requireCustomer();
  const granted = form.get("marketing") === "on";
  await getMarketingRepository().setConsent(customer.authUserId, granted, "account");
  revalidatePath("/cuenta");
  return { ok: granted ? "Listo: vas a recibir novedades. Podés darte de baja cuando quieras." : "Listo: no vas a recibir novedades ni ofertas." };
}

export async function addAddressAction(_state: FormState, form: FormData): Promise<FormState> {
  if (!accountsAvailable()) return UNAVAILABLE;
  const customer = await requireCustomer();
  const parsed = parseAddress(form);
  if (!parsed.ok) return { fields: parsed.errors };
  try {
    await getCustomerRepository().addAddress(customer.id, parsed.value);
  } catch (error) {
    return dataError(error);
  }
  revalidatePath("/cuenta");
  return { ok: "Dirección agregada." };
}

export async function deleteAddressAction(form: FormData): Promise<void> {
  if (!accountsAvailable()) return;
  const customer = await requireCustomer();
  try {
    await getCustomerRepository().deleteAddress(customer.id, String(form.get("addressId") ?? ""));
  } catch (error) {
    if (!(error instanceof CustomerDataError)) throw error;
  }
  revalidatePath("/cuenta");
}

export async function setDefaultAddressAction(form: FormData): Promise<void> {
  if (!accountsAvailable()) return;
  const customer = await requireCustomer();
  try {
    await getCustomerRepository().setDefaultAddress(customer.id, String(form.get("addressId") ?? ""));
  } catch (error) {
    if (!(error instanceof CustomerDataError)) throw error;
  }
  revalidatePath("/cuenta");
}
