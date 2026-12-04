"use client";

import { useActionState } from "react";
import { createThemeAction, deleteThemeAction, renameThemeAction, setThemeActiveAction } from "@/app/admin/tematicas/actions";
import { Button, ConfirmSubmitButton } from "@/components/admin/ui";
import { Field, Status } from "./forms";

export function ThemeNameForm({ themeId, label = "" }: { themeId?: string; label?: string }) {
  const [state, action, pending] = useActionState(themeId ? renameThemeAction : createThemeAction, {});
  return (
    <form action={action} className="quote-form" noValidate>
      <Status state={state} />
      {themeId && <input type="hidden" name="themeId" value={themeId} />}
      <Field
        name="label"
        label={themeId ? "Nombre" : "Nombre de la nueva subcategoría"}
        state={state}
        // A created theme leaves the field empty; an error keeps what was typed.
        defaultValue={state.values && !state.ok ? state.values.label : label}
        required
      />
      <div>
        <Button type="submit" variant="primary" loading={pending}>
          {themeId ? "Guardar nombre" : "Crear subcategoría"}
        </Button>
      </div>
    </form>
  );
}

export function ThemeActiveForm({ themeId, label, active }: { themeId: string; label: string; active: boolean }) {
  const [state, action, pending] = useActionState(setThemeActiveAction, {});
  return (
    <form action={action}>
      <Status state={state} />
      <input type="hidden" name="themeId" value={themeId} />
      <input type="hidden" name="active" value={String(!active)} />
      {active ? (
        <ConfirmSubmitButton
          title={`¿Archivar «${label}»?`}
          description="Deja de mostrarse en la tienda y no se puede elegir en diseños nuevos. Los diseños que la tienen la conservan. Podés reactivarla."
          confirmLabel="Archivar"
          variant="secondary"
          size="md"
        >
          Archivar subcategoría
        </ConfirmSubmitButton>
      ) : (
        <Button type="submit" variant="secondary" loading={pending}>
          Reactivar subcategoría
        </Button>
      )}
    </form>
  );
}

export function DeleteThemeForm({ themeId, label }: { themeId: string; label: string }) {
  const [state, action] = useActionState(deleteThemeAction, {});
  return (
    <form action={action}>
      <Status state={state} />
      <input type="hidden" name="themeId" value={themeId} />
      <ConfirmSubmitButton title={`¿Eliminar «${label}»?`} description="No se puede deshacer." confirmLabel="Eliminar" variant="critical" size="md">
        Eliminar subcategoría
      </ConfirmSubmitButton>
    </form>
  );
}
