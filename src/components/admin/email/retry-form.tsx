"use client";

import { retryEmailAction } from "@/app/admin/emails/actions";
import { ConfirmSubmitButton, VisuallyHidden } from "@/components/admin/ui";

export function RetryEmailForm({ id, label }: { id: string; label: string }) {
  return (
    <form action={retryEmailAction}>
      <input type="hidden" name="id" value={id} />
      <ConfirmSubmitButton
        title="¿Reintentar el envío?"
        description="Vuelve a la cola con un plazo nuevo. Si el estado del pedido o encargo ya cambió, no se envía."
        confirmLabel="Reintentar"
        confirmVariant="primary"
        variant="secondary"
      >
        Reintentar<VisuallyHidden> {label}</VisuallyHidden>
      </ConfirmSubmitButton>
    </form>
  );
}
