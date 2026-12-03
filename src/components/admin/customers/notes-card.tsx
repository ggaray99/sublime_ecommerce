import { argentinaDateTime } from "@/components/admin/orders/detail-helpers";
import detail from "@/components/admin/orders/detail.module.css";
import { Card, Stack } from "@/components/admin/ui";
import { MAX_NOTE_LENGTH, type CustomerNote } from "@/server/customers/notes";
import { AddNoteForm, DeleteNoteForm } from "./notes-forms";
import styles from "./profile.module.css";

/** Staff-only notes on the account, newest first. */
export function CustomerNotesCard({ authUserId, notes }: { authUserId: string; notes: CustomerNote[] }) {
  return (
    <Card section id="notas" title="Notas internas">
      <Stack gap={3}>
        <p className={detail.meta}>Solo las ve el equipo de administración. El cliente nunca las ve.</p>
        <AddNoteForm authUserId={authUserId} maxLength={MAX_NOTE_LENGTH} />
        {notes.length ? (
          <ul className={styles.records}>
            {notes.map((note) => (
              <li key={note.id} className={styles.record}>
                <p className={styles.note}>{note.body}</p>
                <p className={detail.meta}>
                  {note.authorEmail} · <time dateTime={note.createdAt.toISOString()}>{argentinaDateTime(note.createdAt)}</time>
                </p>
                <DeleteNoteForm authUserId={authUserId} noteId={note.id} label={`del ${argentinaDateTime(note.createdAt)}`} />
              </li>
            ))}
          </ul>
        ) : (
          <p className={detail.muted}>Todavía no hay notas.</p>
        )}
      </Stack>
    </Card>
  );
}
