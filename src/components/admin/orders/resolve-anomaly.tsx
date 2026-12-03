"use client";

import { useActionState, useState } from "react";
import { resolveAnomalyAction } from "@/app/admin/pedidos/actions";
import styles from "@/components/admin/orders/detail.module.css";
import { useSaveToast } from "@/components/admin/products/product-form-parts";
import { Button, Textarea } from "@/components/admin/ui";
import type { AdminFormState } from "@/server/admin/guard";

const NO_RESULT: AdminFormState = {};

/** "Marcar como resuelta": the note saying what was done is required. */
export function ResolveAnomaly({ orderId, anomalyId, maxLength }: { orderId: string; anomalyId: string; maxLength: number }) {
  const [state, dispatch, pending] = useActionState(resolveAnomalyAction, NO_RESULT);
  const [note, setNote] = useState("");
  useSaveToast(state);

  return (
    <form action={dispatch} className={styles.dialogForm}>
      <input type="hidden" name="orderId" value={orderId} />
      <input type="hidden" name="anomalyId" value={anomalyId} />
      {state.error && (
        <p className={styles.dialogError} role="alert">
          {state.error}
        </p>
      )}
      <Textarea
        name="note"
        label="Cómo se resolvió"
        hint="Obligatorio. Queda registrado en Actividad."
        required
        maxLength={maxLength}
        rows={2}
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />
      <Button type="submit" variant="secondary" loading={pending}>
        Marcar como resuelta
      </Button>
    </form>
  );
}
