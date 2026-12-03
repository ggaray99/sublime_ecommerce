"use client";

import { useActionState } from "react";
import { announcementAction, type AnnouncementState } from "@/app/admin/emails/actions";
import { Button, Card, Input, Stack, Textarea } from "@/components/admin/ui";
import { BODY_MAX, SUBJECT_MAX } from "@/server/marketing/announcement";
import { Checkbox, Status } from "../forms";

/** Two steps in one form: preview, then confirm exactly what was previewed. */
export function AnnouncementForm({ id }: { id: string }) {
  const [state, action, pending] = useActionState<AnnouncementState, FormData>(announcementAction, {});
  if (state.ok) return <Status state={state} />;
  const values = state.values ?? {};
  const preview = state.preview;
  return (
    <form action={action} noValidate>
      <Stack gap={4}>
        <Status state={state} />
        <input type="hidden" name="id" value={id} />
        <Card title="Mensaje">
          <Stack gap={3}>
            <Input name="subject" label="Asunto" required maxLength={SUBJECT_MAX} defaultValue={values.subject} error={state.fields?.subject} />
            <Textarea name="body" label="Texto" required rows={8} maxLength={BODY_MAX} defaultValue={values.body} error={state.fields?.body} hint="Una línea en blanco separa párrafos." />
            <Input name="linkUrl" label="Enlace (opcional)" type="url" defaultValue={values.linkUrl} error={state.fields?.linkUrl} hint="Por ejemplo, la página de los diseños nuevos. Con https://." />
            <div>
              <Button type="submit" name="intent" value="preview" variant={preview ? "secondary" : "primary"} loading={pending}>
                Ver vista previa
              </Button>
            </div>
          </Stack>
        </Card>
        {preview && (
          <Card title="Vista previa">
            <Stack gap={3}>
              <p>
                <strong>Asunto:</strong> {preview.subject}
              </p>
              <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{preview.text}</p>
              <p>
                <strong>{preview.recipients}</strong> {preview.recipients === 1 ? "persona lo va a recibir" : "personas lo van a recibir"} (dieron consentimiento y confirmaron su email).
              </p>
              <input type="hidden" name="previewed" value={preview.digest} />
              <Checkbox name="confirm" label="Revisé el mensaje y quiero enviarlo" defaultChecked={false} />
              <div>
                <Button type="submit" name="intent" value="send" variant="primary" loading={pending} disabled={preview.recipients === 0}>
                  Enviar a {preview.recipients}
                </Button>
              </div>
            </Stack>
          </Card>
        )}
      </Stack>
    </form>
  );
}
