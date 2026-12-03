"use client";

import { useActionState, useId, useState } from "react";
import { orderAction } from "@/app/admin/pedidos/actions";
import { refundAmountInput } from "@/components/admin/orders/detail-helpers";
import styles from "@/components/admin/orders/detail.module.css";
import { SavedMessage, useSaveToast } from "@/components/admin/products/product-form-parts";
import { Button, Dialog, Input, Select, Textarea } from "@/components/admin/ui";
import { formatPrice } from "@/lib/format";
import type { AdminFormState } from "@/server/admin/guard";
import { REFUND_METHODS, REFUND_NOTE_MAX, REFUND_REFERENCE_MAX } from "@/server/orders/lifecycle-fields";

const NO_RESULT: AdminFormState = {};

/**
 * "Registrar reembolso": a record of money already returned outside the panel.
 * Offered while something received is not refunded. Each opening gets its own
 * key, so a double submit records it once. Stays mounted to show the result.
 */
export function RefundAction({ orderId, code, remainingMinor }: { orderId: string; code: string; remainingMinor: number }) {
  const formId = useId();
  const [state, dispatch, pending] = useActionState(orderAction, NO_RESULT);
  const [open, setOpen] = useState(false);
  // The result present when the dialog opened: older results never show in it.
  const [baseline, setBaseline] = useState<AdminFormState>(NO_RESULT);
  const [key, setKey] = useState("");
  // Controlled, so a failed submit keeps what was typed.
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  useSaveToast(state);

  const result = state !== baseline ? state : NO_RESULT;
  const fields = result.fields ?? {};

  function show() {
    setBaseline(state);
    setKey(crypto.randomUUID());
    setAmount(refundAmountInput(remainingMinor));
    setMethod("");
    setReference("");
    setNote("");
    setOpen(true);
  }

  return (
    <div className={styles.actionsBody}>
      {remainingMinor > 0 && (
        <>
          <Button variant="secondary" fullWidth onClick={show}>
            Registrar reembolso
          </Button>
          <Dialog
            open={open && !result.ok}
            onClose={() => setOpen(false)}
            size="sm"
            title={`Registrar un reembolso de ${code}`}
            description={`Solo deja constancia: no se mueve dinero desde el panel (tampoco en Mercado Pago). Hacé la devolución primero. Queda por reembolsar hasta ${formatPrice(remainingMinor / 100)}. El estado del pedido y el stock no cambian.`}
            dismissible={!pending}
            actions={
              <>
                <Button variant="secondary" onClick={() => setOpen(false)} disabled={pending}>
                  Volver
                </Button>
                <Button type="submit" form={formId} variant="primary" loading={pending}>
                  Registrar reembolso
                </Button>
              </>
            }
          >
            <form id={formId} action={dispatch} className={styles.dialogForm}>
              <input type="hidden" name="orderId" value={orderId} />
              <input type="hidden" name="intent" value="refund" />
              <input type="hidden" name="idempotencyKey" value={key} />
              {result.error && (
                <p className={styles.dialogError} role="alert">
                  {result.error}
                </p>
              )}
              <Input
                name="amount"
                label="Importe (ARS)"
                hint="Sin separador de miles (ej.: 1500 o 1500,50)."
                inputMode="decimal"
                required
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                error={fields.amount}
              />
              <Select
                name="method"
                label="Medio"
                required
                placeholder="Elegí cómo se devolvió"
                options={[...REFUND_METHODS]}
                value={method}
                onChange={(event) => setMethod(event.target.value)}
                error={fields.method}
              />
              <Input
                name="reference"
                label="Referencia"
                hint="Opcional (n.º de operación o comprobante)."
                maxLength={REFUND_REFERENCE_MAX}
                value={reference}
                onChange={(event) => setReference(event.target.value)}
                error={fields.reference}
              />
              <Textarea
                name="note"
                label="Motivo"
                hint="Obligatorio. Queda en el historial del pedido."
                required
                maxLength={REFUND_NOTE_MAX}
                rows={3}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                error={fields.note}
              />
            </form>
          </Dialog>
        </>
      )}
      <SavedMessage state={state} />
    </div>
  );
}
