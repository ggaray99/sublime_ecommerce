"use client";

import { useActionState } from "react";
import { addCustomerNoteAction, deleteCustomerNoteAction } from "@/app/admin/clientes/actions";
import { Button, ConfirmSubmitButton, Stack, Textarea, VisuallyHidden } from "@/components/admin/ui";
import { Status } from "../forms";

export function AddNoteForm({ authUserId, maxLength }: { authUserId: string; maxLength: number }) {
  const [state, action, pending] = useActionState(addCustomerNoteAction, {});
  return (
    <form action={action} noValidate>
      <Stack gap={2}>
        <Status state={state} />
        <input type="hidden" name="customer" value={authUserId} />
        <Textarea
          name="body"
          label="Nueva nota"
          rows={3}
          maxLength={maxLength}
          required
          // A saved note leaves the field empty; an error keeps what was typed.
          defaultValue={state.error ? state.values?.body : ""}
        />
        <div>
          <Button type="submit" variant="primary" loading={pending}>
            Agregar nota
          </Button>
        </div>
      </Stack>
    </form>
  );
}

export function DeleteNoteForm({ authUserId, noteId, label }: { authUserId: string; noteId: string; label: string }) {
  const [state, action] = useActionState(deleteCustomerNoteAction, {});
  return (
    <form action={action}>
      <Status state={state} />
      <input type="hidden" name="customer" value={authUserId} />
      <input type="hidden" name="noteId" value={noteId} />
      <ConfirmSubmitButton title="¿Eliminar la nota?" description="No se puede deshacer." confirmLabel="Eliminar">
        Eliminar<VisuallyHidden> la nota {label}</VisuallyHidden>
      </ConfirmSubmitButton>
    </form>
  );
}
