"use client";

import { useActionState, useId, useState } from "react";
import { orderAction } from "@/app/admin/pedidos/actions";
import { manualPaymentCopy } from "@/components/admin/orders/detail-helpers";
import styles from "@/components/admin/orders/detail.module.css";
import { SavedMessage, useSaveToast } from "@/components/admin/products/product-form-parts";
import { Button, Dialog, Input, Select, Textarea } from "@/components/admin/ui";
import type { AdminFormState } from "@/server/admin/guard";
import { JUSTIFICATION_MAX, MANUAL_PAYMENT_METHODS, REFERENCE_MAX } from "@/server/orders/manual-payment-fields";
import type { OrderStatus } from "@/server/orders/repository";

const NO_RESULT: AdminFormState = {};

/**
 * "Confirmar pago" by hand: asks how it was paid and why it is confirmed, both
 * kept in the order history. Stays mounted after the order moves on, so the
 * result of the confirmation is still shown.
 */
export function ManualPaymentAction({ orderId, code, status }: { orderId: string; code: string; status: OrderStatus }) {
  const formId = useId();
  const [state, dispatch, pending] = useActionState(orderAction, NO_RESULT);
  const [open, setOpen] = useState(false);
  // The result present when the dialog opened: older results never show in it.
  const [baseline, setBaseline] = useState<AdminFormState>(NO_RESULT);
  // Controlled, so a failed submit keeps what was typed.
  const [paymentMethod, setPaymentMethod] = useState("");
  const [reference, setReference] = useState("");
  const [justification, setJustification] = useState("");
  useSaveToast(state);

  const copy = manualPaymentCopy(status, code);
  const result = state !== baseline ? state : NO_RESULT;
  const fields = result.fields ?? {};

  return (
    <div className={styles.actionsBody}>
      {copy && (
        <>
          <Button
            variant="primary"
            fullWidth
            onClick={() => {
              setBaseline(state);
              setOpen(true);
            }}
          >
            {copy.label}
          </Button>
          <Dialog
            open={open && !result.ok}
            onClose={() => setOpen(false)}
            size="sm"
            title={copy.title}
            description={copy.description}
            dismissible={!pending}
            actions={
              <>
                <Button variant="secondary" onClick={() => setOpen(false)} disabled={pending}>
                  Volver
                </Button>
                <Button type="submit" form={formId} variant="primary" loading={pending}>
                  {copy.label}
                </Button>
              </>
            }
          >
            <form id={formId} action={dispatch} className={styles.dialogForm}>
              <input type="hidden" name="orderId" value={orderId} />
              <input type="hidden" name="intent" value="confirm" />
              {result.error && (
                <p className={styles.dialogError} role="alert">
                  {result.error}
                </p>
              )}
              <Select
                name="paymentMethod"
                label="Medio de pago"
                required
                placeholder="Elegí cómo se pagó"
                options={[...MANUAL_PAYMENT_METHODS]}
                value={paymentMethod}
                onChange={(event) => setPaymentMethod(event.target.value)}
                error={fields.paymentMethod}
              />
              <Input
                name="reference"
                label="Referencia"
                hint="Opcional (n.º de operación o comprobante)."
                maxLength={REFERENCE_MAX}
                value={reference}
                onChange={(event) => setReference(event.target.value)}
                error={fields.reference}
              />
              <Textarea
                name="justification"
                label="Justificación"
                hint="Obligatoria: cómo verificaste el pago. Queda en el historial del pedido."
                required
                maxLength={JUSTIFICATION_MAX}
                rows={3}
                value={justification}
                onChange={(event) => setJustification(event.target.value)}
                error={fields.justification}
              />
            </form>
          </Dialog>
        </>
      )}
      <SavedMessage state={state} />
    </div>
  );
}
