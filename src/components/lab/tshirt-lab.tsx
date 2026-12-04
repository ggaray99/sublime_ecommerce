"use client";

import Image from "next/image";
import { useActionState, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { submitTshirtOrderAction, uploadLabImageAction, type LabFormState } from "@/app/encargos/lab-actions";
import {
  CATALOG_DESIGNS,
  CATALOG_DESIGN_SIZE,
  catalogDesignSrc,
  clampPlacement,
  printArea,
  printWidthCm,
  SCALE_RANGE,
  SHIRT_COLORS,
  SHIRT_SIDES,
  SHIRT_SIZES,
  shirtTemplateSrc,
  TEMPLATE_PX,
  type Placement,
  type ShirtColor,
  type ShirtSide,
} from "@/lib/lab/tshirt";

type DesignChoice =
  | { source: "catalog"; id: string; name: string; aspect: number }
  | { source: "upload"; uploadId: string; name: string; aspect: number; src: string; widthPx: number };

type Print = { design: DesignChoice | null; placement: Placement };

const SIDES = Object.keys(SHIRT_SIDES) as ShirtSide[];
const emptyPrint = (): Print => ({ design: null, placement: { scale: 0.7, x: 0.5, y: 0.35 } });

const pct = (n: number) => `${(n / TEMPLATE_PX) * 100}%`;

/** The aspect ratio a design is placed with; square until one is chosen. */
const aspectOf = (print: Print) => print.design?.aspect ?? 1;

/** Printed resolution of an uploaded design at its current size. */
function dpiOf(print: Print) {
  if (print.design?.source !== "upload") return null;
  return Math.round(print.design.widthPx / (printWidthCm(clampPlacement(print.placement, aspectOf(print))) / 2.54));
}

export function TshirtLab() {
  const [color, setColor] = useState<ShirtColor>("black");
  // The editor shows one side at a time; each keeps its own design and placement.
  const [side, setSide] = useState<ShirtSide>("front");
  const [prints, setPrints] = useState<Record<ShirtSide, Print>>(() => ({ front: emptyPrint(), back: emptyPrint() }));
  const [sizes, setSizes] = useState<Record<string, number>>({ M: 1 });
  const [uploadError, setUploadError] = useState("");
  const [uploading, setUploading] = useState(false);
  // Created on the first submit (never while prerendering: it would be shared by every visitor)
  // and reused on retries, so a double click or a resend never creates two requests.
  const idempotencyKey = useRef("");
  const submit = (formData: FormData) => {
    idempotencyKey.current ||= crypto.randomUUID();
    formData.set("idempotencyKey", idempotencyKey.current);
    action(formData);
  };
  const [state, action, pending] = useActionState<LabFormState, FormData>(submitTshirtOrderAction, {});
  const areaRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ dx: number; dy: number } | null>(null);

  const area = printArea(color, side);
  const { design, placement } = prints[side];
  const aspect = aspectOf(prints[side]);
  const placed = clampPlacement(placement, aspect);
  const designSrc = design ? (design.source === "catalog" ? catalogDesignSrc(design.id, color) : design.src) : null;
  const widthCm = printWidthCm(placed);
  const dpi = dpiOf(prints[side]);
  const printed = SIDES.filter((s) => prints[s].design);
  const lowResolution = printed.filter((s) => (dpiOf(prints[s]) ?? 150) < 150);
  const total = Object.values(sizes).reduce((sum, n) => sum + (n || 0), 0);

  const setDesign = (target: ShirtSide, next: DesignChoice | null) => setPrints((all) => ({ ...all, [target]: { ...all[target], design: next } }));
  const move = (patch: Partial<Placement>) =>
    setPrints((all) => ({ ...all, [side]: { ...all[side], placement: clampPlacement({ ...all[side].placement, ...patch }, aspectOf(all[side])) } }));
  // Dragging fires many pointer events per frame: apply at most one move per frame.
  const pendingMove = useRef<Partial<Placement> | null>(null);
  const moveOnNextFrame = (patch: Partial<Placement>) => {
    if (!pendingMove.current) {
      requestAnimationFrame(() => {
        if (pendingMove.current) move(pendingMove.current);
        pendingMove.current = null;
      });
    }
    pendingMove.current = patch;
  };

  function pointerPosition(event: ReactPointerEvent) {
    const rect = areaRef.current!.getBoundingClientRect();
    return { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height };
  }

  function pickCatalog(id: string, name: string) {
    setDesign(side, { source: "catalog", id, name, aspect: CATALOG_DESIGN_SIZE.width / CATALOG_DESIGN_SIZE.height });
  }

  async function upload(input: HTMLInputElement) {
    const file = input.files?.[0];
    if (!file) return;
    // Kept now: the customer may switch sides while the file travels.
    const target = side;
    input.value = "";
    setUploadError("");
    setUploading(true);
    const form = new FormData();
    form.set("file", file);
    const result = await uploadLabImageAction(form);
    setUploading(false);
    if (!result.ok) return setUploadError(result.error);
    const { uploadId, name, preview, widthPx, heightPx } = result;
    setDesign(target, { source: "upload", uploadId, name, src: preview, aspect: widthPx / heightPx || 1, widthPx });
  }

  const order = JSON.stringify({
    color,
    prints: printed.map((s) => {
      const chosen = prints[s].design!;
      return {
        side: s,
        design: chosen.source === "catalog" ? { source: "catalog", id: chosen.id } : { source: "upload", uploadId: chosen.uploadId, name: chosen.name },
        placement: clampPlacement(prints[s].placement, chosen.aspect),
      };
    }),
    sizes: Object.entries(sizes).map(([size, quantity]) => ({ size, quantity })),
  });
  const value = (key: string) => state.values?.[key] ?? "";

  return (
    <div className="lab lab--shirt">
      <div className="shirt-editor">
        <div className="shirt-stage">
          <Image
            className="shirt-stage__photo"
            src={shirtTemplateSrc(color, side)}
            alt={`Remera ${SHIRT_COLORS[color].toLowerCase()}, ${SHIRT_SIDES[side].toLowerCase()}`}
            width={1080}
            height={1080}
            sizes="(max-width: 899px) 100vw, 560px"
            preload
          />
          <div
            ref={areaRef}
            className="shirt-stage__area"
            style={{ left: pct(area.left), top: pct(area.top), width: pct(area.width), height: pct(area.height) }}
            onPointerMove={(event) => {
              if (!drag.current) return;
              const pos = pointerPosition(event);
              moveOnNextFrame({ x: pos.x - drag.current.dx, y: pos.y - drag.current.dy });
            }}
            onPointerUp={() => (drag.current = null)}
            onPointerCancel={() => (drag.current = null)}
          >
            {designSrc && (
              <Image
                className={`shirt-stage__design${color === "white" ? " is-multiply" : ""}`}
                src={designSrc}
                // Catalog designs go through the optimizer; an upload is a local object URL.
                width={design?.source === "upload" ? design.widthPx || 1000 : CATALOG_DESIGN_SIZE.width}
                height={design?.source === "upload" ? Math.round((design.widthPx || 1000) / aspect) : CATALOG_DESIGN_SIZE.height}
                unoptimized={design?.source === "upload"}
                sizes="(max-width: 899px) 60vw, 340px"
                alt={`Diseño ${design!.name}`}
                draggable={false}
                style={{ width: `${placed.scale * 100}%`, left: `${placed.x * 100}%`, top: `${placed.y * 100}%` }}
                onPointerDown={(event) => {
                  event.currentTarget.parentElement!.setPointerCapture(event.pointerId);
                  const pos = pointerPosition(event);
                  drag.current = { dx: pos.x - placed.x, dy: pos.y - placed.y };
                }}
              />
            )}
          </div>
        </div>

        <div className="shirt-controls">
          <fieldset className="lab-options">
            <legend>Color</legend>
            {(Object.keys(SHIRT_COLORS) as ShirtColor[]).map((c) => (
              <label key={c} className="lab-option">
                <input type="radio" name="shirt-color" checked={color === c} onChange={() => setColor(c)} />
                {SHIRT_COLORS[c]}
              </label>
            ))}
          </fieldset>
          <fieldset className="lab-options">
            <legend>Estampa en (uno o los dos lados)</legend>
            {SIDES.map((s, index) => (
              <label key={s} className="lab-option">
                <input type="radio" name="shirt-side" checked={side === s} onChange={() => setSide(s)} />
                {index + 1}. {SHIRT_SIDES[s]}
                {prints[s].design ? " ✓" : ""}
              </label>
            ))}
          </fieldset>

          <fieldset className="lab-options lab-options--designs">
            <legend>Diseño del lado: {SHIRT_SIDES[side]}</legend>
            {CATALOG_DESIGNS.map((d) => (
              <button
                key={d.id}
                type="button"
                className="lab-design-pick"
                aria-pressed={design?.source === "catalog" && design.id === d.id}
                onClick={() => pickCatalog(d.id, d.name)}
              >
                <Image src={catalogDesignSrc(d.id, color)} alt="" width={CATALOG_DESIGN_SIZE.width} height={CATALOG_DESIGN_SIZE.height} sizes="96px" />
                {d.name}
              </button>
            ))}
            <label className="lab-design-pick lab-design-pick--upload">
              <input type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => upload(event.currentTarget)} disabled={uploading} />
              {uploading ? "Subiendo…" : design?.source === "upload" ? `Tuyo: ${design.name}` : "+ Subir el tuyo"}
            </label>
          </fieldset>
          {uploadError && <p className="form-alert" role="alert">{uploadError}</p>}

          {design && (
            <div className="lab-position">
              <div className="field">
                <label htmlFor="shirt-scale">Tamaño: {widthCm.toLocaleString("es-AR")} cm de ancho</label>
                <input id="shirt-scale" type="range" min={SCALE_RANGE.min} max={SCALE_RANGE.max} step={0.01} value={placed.scale} onChange={(e) => move({ scale: Number(e.currentTarget.value) })} />
              </div>
              <div className="field">
                <label htmlFor="shirt-x">Posición horizontal</label>
                <input id="shirt-x" type="range" min={0} max={1} step={0.01} value={placed.x} onChange={(e) => move({ x: Number(e.currentTarget.value) })} />
              </div>
              <div className="field">
                <label htmlFor="shirt-y">Posición vertical</label>
                <input id="shirt-y" type="range" min={0} max={1} step={0.01} value={placed.y} onChange={(e) => move({ y: Number(e.currentTarget.value) })} />
              </div>
              <button type="button" className="link-button" onClick={() => move({ x: 0.5 })}>
                Centrar
              </button>
              <p className="muted">También podés arrastrar el diseño sobre la remera.</p>
              <button type="button" className="link-button" onClick={() => setDesign(side, null)}>
                Quitar el diseño de este lado
              </button>
              {dpi !== null && dpi < 150 && <p className="lab-dpi lab-dpi--bad">Resolución baja ({dpi} dpi): achicalo o subí una imagen más grande.</p>}
              {dpi !== null && dpi >= 150 && dpi < 300 && <p className="lab-dpi lab-dpi--warn">Resolución aceptable ({dpi} dpi).</p>}
            </div>
          )}
          {prints.front.design && !prints.back.design && side === "front" && (
            <button type="button" className="btn" onClick={() => setSide("back")}>
              Agregar diseño en la espalda (opcional)
            </button>
          )}
          {lowResolution.some((s) => s !== side) && (
            <p className="lab-dpi lab-dpi--bad">Revisá el lado {lowResolution.map((s) => SHIRT_SIDES[s].toLowerCase()).join(" y ")}: tiene resolución baja.</p>
          )}
        </div>
      </div>

      <section className="lab__step" aria-labelledby="shirt-sizes">
        <h2 id="shirt-sizes">Talles y cantidades</h2>
        <div className="lab-sizes">
          {SHIRT_SIZES.map((size) => (
            <div key={size} className="field">
              <label htmlFor={`size-${size}`}>{size}</label>
              <input
                id={`size-${size}`}
                type="number"
                min={0}
                max={200}
                value={sizes[size] ?? 0}
                onChange={(e) => {
                  // Read the value now: the event is gone by the time the updater runs.
                  const quantity = Math.max(0, Math.min(200, Math.round(Number(e.currentTarget.value) || 0)));
                  setSizes((s) => ({ ...s, [size]: quantity }));
                }}
              />
            </div>
          ))}
        </div>
        <p role="status">
          <strong>
            {total} {total === 1 ? "remera" : "remeras"}
          </strong>
        </p>
      </section>

      <section className="lab__step" aria-labelledby="shirt-contact">
        <h2 id="shirt-contact">Tus datos</h2>
        <form action={submit} className="quote-form" noValidate>
          {state.error && (
            <p className="form-alert" role="alert">
              {state.error}
            </p>
          )}
          <input type="hidden" name="order" value={order} />
          <div className="visually-hidden" aria-hidden="true">
            <label htmlFor="shirt-website">No completar</label>
            <input id="shirt-website" name="website" tabIndex={-1} autoComplete="off" />
          </div>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="shirt-name">Nombre *</label>
              <input id="shirt-name" name="name" autoComplete="name" defaultValue={value("name")} aria-invalid={Boolean(state.fields?.name)} />
              {state.fields?.name && <p className="field__error">{state.fields.name}</p>}
            </div>
            <div className="field">
              <label htmlFor="shirt-email">Email *</label>
              <input id="shirt-email" name="email" type="email" autoComplete="email" defaultValue={value("email")} aria-invalid={Boolean(state.fields?.email)} />
              {state.fields?.email && <p className="field__error">{state.fields.email}</p>}
            </div>
          </div>
          <div className="field">
            <label htmlFor="shirt-notes">Comentarios</label>
            <textarea id="shirt-notes" name="notes" rows={3} defaultValue={value("notes")} placeholder="Opcional: tela, fecha, cualquier detalle." />
          </div>
          <button type="submit" className="btn btn--acid btn--lg" disabled={pending || !printed.length || total === 0 || lowResolution.length > 0}>
            {pending ? "Preparando tu remera…" : "Pedir presupuesto"}
          </button>
          <p className="fine-print">Publicamos el presupuesto en la página privada de tu encargo: guardá el enlace. Al enviar confirmás que tenés derecho a usar la imagen que subiste.</p>
        </form>
      </section>
    </div>
  );
}
