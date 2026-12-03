"use client";

import Link from "next/link";
import { useActionState } from "react";
import {
  changePasswordAction,
  requestPasswordResetAction,
  resendVerificationAction,
  resetPasswordAction,
  updateMarketingAction,
  verifyEmailAction,
} from "@/app/cuenta/actions";
import { Field, MarketingConsent, Status } from "./forms";

export function ResetRequestForm() {
  const [state, action, pending] = useActionState(requestPasswordResetAction, {});
  return (
    <form action={action} className="quote-form account-form" noValidate>
      <Status state={state} />
      <Field name="email" label="Email de tu cuenta" type="email" state={state} autoComplete="email" defaultValue={state.values?.email} required />
      <button type="submit" className="btn btn--acid btn--lg" disabled={pending}>
        {pending ? "Procesando…" : "Enviarme el enlace"}
      </button>
      <p className="fine-print">
        <Link href="/cuenta/ingresar">Volver a ingresar</Link>.
      </p>
    </form>
  );
}

function NewPasswordFields({ state }: { state: Parameters<typeof Status>[0]["state"] }) {
  return (
    <>
      <Field name="password" label="Contraseña nueva" type="password" state={state} autoComplete="new-password" hint="Mínimo 8 caracteres." required />
      <Field name="confirmation" label="Repetí la contraseña nueva" type="password" state={state} autoComplete="new-password" required />
    </>
  );
}

export function ResetPasswordForm({ token }: { token: string }) {
  const [state, action, pending] = useActionState(resetPasswordAction, {});
  return (
    <form action={action} className="quote-form account-form" noValidate>
      <Status state={state} />
      <input type="hidden" name="token" value={token} />
      <NewPasswordFields state={state} />
      <button type="submit" className="btn btn--acid btn--lg" disabled={pending}>
        {pending ? "Guardando…" : "Guardar contraseña"}
      </button>
      <p className="fine-print">
        <Link href="/recuperar">Pedir un enlace nuevo</Link>.
      </p>
    </form>
  );
}

export function ChangePasswordForm() {
  const [state, action, pending] = useActionState(changePasswordAction, {});
  return (
    <form action={action} className="quote-form account-form" noValidate key={state.ok ?? "change-password"}>
      <Status state={state} />
      <Field name="currentPassword" label="Contraseña actual" type="password" state={state} autoComplete="current-password" required />
      <NewPasswordFields state={state} />
      <button type="submit" className="btn btn--coal" disabled={pending}>
        {pending ? "Guardando…" : "Cambiar contraseña"}
      </button>
      <p className="fine-print">
        <Link href="/cuenta">Volver a Mi cuenta</Link>.
      </p>
    </form>
  );
}

/** A button, not an automatic visit: mail scanners that open links confirm nothing. */
export function VerifyEmailForm({ token }: { token: string }) {
  const [state, action, pending] = useActionState(verifyEmailAction, {});
  return (
    <form action={action} className="quote-form account-form">
      <Status state={state} />
      <input type="hidden" name="token" value={token} />
      {!state.ok && (
        <button type="submit" className="btn btn--acid btn--lg" disabled={pending}>
          {pending ? "Confirmando…" : "Confirmar mi email"}
        </button>
      )}
      <p className="fine-print">
        <Link href="/cuenta">Ir a Mi cuenta</Link>.
      </p>
    </form>
  );
}

export function ResendVerificationForm() {
  const [state, action, pending] = useActionState(resendVerificationAction, {});
  return (
    <form action={action}>
      <Status state={state} />
      <button type="submit" className="btn btn--coal" disabled={pending}>
        {pending ? "Enviando…" : "Reenviar el email de confirmación"}
      </button>
    </form>
  );
}

export function MarketingForm({ granted }: { granted: boolean }) {
  const [state, action, pending] = useActionState(updateMarketingAction, {});
  return (
    <form action={action} className="quote-form">
      <Status state={state} />
      <MarketingConsent defaultChecked={granted} />
      <button type="submit" className="btn btn--coal" disabled={pending}>
        {pending ? "Guardando…" : "Guardar preferencia"}
      </button>
    </form>
  );
}
