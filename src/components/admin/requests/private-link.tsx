"use client";

import { useId, useRef, useState } from "react";

/** The customer's private link, to send by hand. Render it on admin pages only. */
export function PrivateLink({ url }: { url: string }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState("");

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setMessage("Enlace copiado.");
    } catch {
      input.current?.select();
      setMessage("No pudimos copiarlo: quedó seleccionado para copiar a mano.");
    }
  }

  return (
    <div className="quote-form">
      <div className="field">
        <label htmlFor={id}>Enlace privado del cliente</label>
        <p className="field__hint" id={`${id}-hint`}>
          El cliente lo recibe por email solo cuando el envío está configurado (ver Emails). Quien tenga el enlace puede ver el encargo y responder el presupuesto.
        </p>
        <input id={id} ref={input} value={url} readOnly onFocus={(event) => event.target.select()} aria-describedby={`${id}-hint`} />
      </div>
      <div className="actions">
        <button type="button" className="btn btn--ghost" onClick={copy}>
          Copiar enlace
        </button>
      </div>
      <p className="muted" role="status">
        {message}
      </p>
    </div>
  );
}
