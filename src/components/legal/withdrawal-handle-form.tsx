"use client";

import { useActionState } from "react";
import { handleWithdrawalAction } from "@/app/admin/arrepentimientos/actions";
import { Button, Textarea } from "@/components/admin/ui";
import type { AdminFormState } from "@/server/admin/guard";
import { RESOLUTION_MAX } from "@/server/orders/withdrawals";

export function WithdrawalHandleForm({ id, code }: { id: string; code: string }) {
  const [state, action, pending] = useActionState<AdminFormState, FormData>(handleWithdrawalAction, {});
  return (
    <form action={action}>
      <input type="hidden" name="id" value={id} />
      <Textarea
        name="note"
        label={`Qué se hizo con ${code}`}
        hint="Obligatorio. Queda en el registro."
        rows={2}
        maxLength={RESOLUTION_MAX}
        required
        defaultValue={state.values?.note ?? ""}
        error={state.error}
      />
      <Button type="submit" variant="secondary" disabled={pending}>
        {pending ? "Guardando…" : "Marcar como atendida"}
      </Button>
    </form>
  );
}
