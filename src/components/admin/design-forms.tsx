"use client";

import { useActionState, useEffect, useId, useRef, useState, type ChangeEvent } from "react";
import {
  checkDesignFileAction,
  createDesignAction,
  deleteDesignAction,
  setDesignStatusAction,
  updateDesignAction,
  uploadDesignFileAction,
} from "@/app/admin/disenos/actions";
import { MOCKUP_KIND_LABELS, MOCKUP_KINDS, type DesignStatus, type MockupKind } from "@/lib/designs/kinds";
import type { GarmentColor } from "@/lib/designs/mockups";
import { formatFileSize, precheckDesignFile } from "@/lib/designs/upload";
import { automaticLabelOf, autoName, hasAlphanumeric, NAME_NEEDS_ALPHANUMERIC, NEW_GROUP_OPTION, type NameSource } from "@/lib/naming";
import type { AdminFormState } from "@/server/admin/guard";
import { ConfirmButton } from "./confirm-button";
import { Checkbox, Field, Status, type Option } from "./forms";

export type DesignFormValues = {
  name: string;
  slug: string;
  description: string;
  categoryId: string;
  kinds: MockupKind[];
  /** Checked color keys per kind; a kind that comes in colors and is missing here starts with all of them checked. */
  colors: Partial<Record<MockupKind, string[]>>;
  /** Checked theme ids. */
  themeIds: string[];
};

/** A design theme offered as a checkbox. */
export type ThemeOption = { id: string; label: string; active?: boolean };

/** The colors each kind's base product comes in; kinds without colors are missing. */
export type KindColorOptions = Partial<Record<MockupKind, GarmentColor[]>>;

const COLORS_HINT = "Los colores salen de la configuración de cada soporte. Destildá los colores donde el diseño no queda bien.";

const ACCEPT = ".png,.jpg,.jpeg,.webp,.psd";
const FILE_HINT =
  "PNG con fondo transparente, 3000 px o más del lado mayor (≈300 dpi). También se aceptan JPG, WebP y PSD (guardado con «Maximizar compatibilidad»). SVG y PDF no.";

type PickedFile = { name: string; size: number; preview: string | null };
type FileCheck =
  | { state: "checking" }
  | { state: "ok"; width: number; height: number; warning: string | null }
  | { state: "error"; message: string }
  | { state: "unchecked" };

/** Browsers can show these right away; a PSD has no preview until it is saved. */
const PREVIEWABLE = /.(png|jpe?g|webp)$/i;

/**
 * The design file input. As soon as a file is picked it is checked on the server
 * (the same rules as saving, nothing is stored) and shown with the result; the
 * admin can remove it or pick another one before saving.
 */
function DesignFileField({ state, label, required }: { state: AdminFormState; label: string; required?: boolean }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  // Only the answer for the latest pick counts.
  const ticket = useRef(0);
  const [picked, setPicked] = useState<PickedFile | null>(null);
  const [check, setCheck] = useState<FileCheck>({ state: "unchecked" });
  const serverError = state.fields?.file;

  useEffect(() => {
    const preview = picked?.preview;
    return () => {
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [picked]);

  // React resets the form after each submit: the picked file goes with it.
  useEffect(() => {
    const form = input.current?.form;
    if (!form) return;
    const onReset = () => {
      ticket.current++;
      setPicked(null);
      setCheck({ state: "unchecked" });
    };
    form.addEventListener("reset", onReset);
    return () => form.removeEventListener("reset", onReset);
  }, []);

  function remove() {
    ticket.current++;
    if (input.current) input.current.value = "";
    setPicked(null);
    setCheck({ state: "unchecked" });
  }

  async function pick(event: ChangeEvent<HTMLInputElement>) {
    const field = event.currentTarget;
    const file = field.files?.[0];
    const current = ++ticket.current;
    if (!file) {
      setPicked(null);
      setCheck({ state: "unchecked" });
      return;
    }
    const problem = precheckDesignFile(file);
    setPicked({ name: file.name, size: file.size, preview: !problem && PREVIEWABLE.test(file.name) ? URL.createObjectURL(file) : null });
    if (problem) {
      field.value = "";
      setCheck({ state: "error", message: problem });
      return;
    }
    setCheck({ state: "checking" });
    const body = new FormData();
    body.append("file", file);
    try {
      const result = await checkDesignFileAction(body);
      if (current !== ticket.current) return;
      if (result.ok) {
        setCheck({ state: "ok", width: result.width, height: result.height, warning: result.warning });
      } else {
        field.value = "";
        setCheck({ state: "error", message: result.error });
      }
    } catch {
      if (current === ticket.current) setCheck({ state: "unchecked" });
    }
  }

  const invalid = check.state === "error" || Boolean(serverError && !picked);
  return (
    <div className="field design-upload">
      <label htmlFor={id}>
        {label}
        {required && " *"}
      </label>
      <input
        ref={input}
        id={id}
        name="file"
        type="file"
        accept={ACCEPT}
        required={required}
        onChange={pick}
        aria-invalid={invalid}
        aria-describedby={[`${id}-hint`, picked ? `${id}-check` : serverError ? `${id}-error` : ""].filter(Boolean).join(" ")}
      />
      <p className="field__hint" id={`${id}-hint`}>
        {FILE_HINT} Hasta 50 MB.
      </p>
      {picked ? (
        <div className="design-upload__picked">
          {/* Only once checked: a browser struggles to draw hundreds of megapixels. */}
          {picked.preview && (check.state === "unchecked" || (check.state === "ok" && check.width * check.height <= 40_000_000)) && (
            // A local blob of the picked file: next/image cannot optimize it.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={picked.preview} alt="Vista previa del archivo elegido" className="design-upload__preview" />
          )}
          <div className="design-upload__info">
            <p className="design-upload__name">
              {picked.name} · {formatFileSize(picked.size)}
            </p>
            <div id={`${id}-check`} role="status">
              {check.state === "checking" && <p className="muted">Revisando el archivo…</p>}
              {check.state === "ok" && (
                <p className={check.warning ? "form-alert" : "design-upload__ok"}>
                  Archivo apto: {check.width} × {check.height} px.{check.warning && ` ${check.warning}`}
                </p>
              )}
              {check.state === "error" && <p className="field__error">{check.message} Elegí otro archivo.</p>}
              {check.state === "unchecked" && <p className="muted">No pudimos revisarlo ahora: se revisa al guardar.</p>}
            </div>
            <button type="button" className="link-button" onClick={remove}>
              Quitar archivo
            </button>
          </div>
        </div>
      ) : (
        serverError && (
          <p className="field__error" id={`${id}-error`}>
            {serverError}
          </p>
        )
      )}
    </div>
  );
}

/**
 * One checkbox per base product; at least one is needed to publish. A product
 * that comes in colors shows its colors inline, one checkbox each; colors of an
 * unchecked product are ignored when saving.
 */
function KindsField({
  state,
  checked,
  colors,
  kindColors,
}: {
  state: AdminFormState;
  checked: MockupKind[];
  colors: Partial<Record<MockupKind, string[]>>;
  kindColors: KindColorOptions;
}) {
  const id = useId();
  const error = state.fields?.kinds;
  const colorError = state.fields?.colors;
  const hasColors = MOCKUP_KINDS.some((kind) => (kindColors[kind] ?? []).length > 0);
  return (
    <fieldset
      className="admin-fieldset design-form__kinds"
      aria-describedby={[`${id}-hint`, error ? `${id}-error` : "", colorError ? `${id}-colors-error` : ""].filter(Boolean).join(" ")}
    >
      <legend>Disponible en</legend>
      <p className="field__hint" id={`${id}-hint`}>
        Elegí al menos un producto para poder publicarlo.
      </p>
      {hasColors && (
        <p className="field__hint" id={`${id}-colors-hint`}>
          {COLORS_HINT}
        </p>
      )}
      {MOCKUP_KINDS.map((kind) => {
        const options = kindColors[kind] ?? [];
        const picked = colors[kind] ?? options.map((color) => color.key);
        return (
          <div key={kind} className="design-form__kind">
            <label className="design-chip design-chip--strong">
              <input name="kinds" type="checkbox" value={kind} defaultChecked={checked.includes(kind)} />
              {MOCKUP_KIND_LABELS[kind]}
            </label>
            {options.length > 0 && (
              <fieldset className="design-form__colors" aria-describedby={`${id}-colors-hint`}>
                <legend className="visually-hidden">Colores de {MOCKUP_KIND_LABELS[kind].toLowerCase()}</legend>
                {options.map((color) => (
                  <label key={color.key} className="design-chip">
                    <input name={`colors-${kind}`} type="checkbox" value={color.key} defaultChecked={picked.includes(color.key)} />
                    {color.label}
                  </label>
                ))}
              </fieldset>
            )}
          </div>
        );
      })}
      {error && (
        <p className="field__error" id={`${id}-error`}>
          {error}
        </p>
      )}
      {colorError && (
        <p className="field__error" id={`${id}-colors-error`}>
          {colorError}
        </p>
      )}
    </fieldset>
  );
}

/**
 * Existing themes as checkboxes, plus a text box to add a new one: it is created
 * on save (or the one with the same name is reused) and linked to the design.
 */
export function ThemesField({
  state,
  form,
  themes,
  checked,
  newTheme,
  numberingTheme = null,
}: {
  state: AdminFormState;
  /** When the fields sit outside their <form>. */
  form?: string;
  themes: ThemeOption[];
  checked: string[];
  newTheme: string;
  /** Editing: the theme the design was numbered with; historical, it never changes. */
  numberingTheme?: { id: string; label: string } | null;
}) {
  const id = useId();
  const error = state.fields?.themeIds;
  const newError = state.fields?.newTheme;
  return (
    <fieldset
      className="admin-fieldset design-form__themes"
      aria-describedby={
        [numberingTheme ? `${id}-numbering` : "", themes.length ? "" : `${id}-empty`, error ? `${id}-error` : ""].filter(Boolean).join(" ") ||
        undefined
      }
    >
      <legend>{numberingTheme ? "Subcategorías actuales" : "Subcategorías"}</legend>
      {numberingTheme && (
        <p className="field__hint" id={`${id}-numbering`}>
          Subcategoría de numeración (histórica): <strong>{numberingTheme.label}</strong>. No cambia nunca. Las marcadas son las subcategorías
          actuales: quitar o sumar cualquiera no cambia el nombre, el número ni la URL.
        </p>
      )}
      {themes.length > 0 ? (
        <div className="design-form__chips">
          {themes.map((theme) => (
            <label key={theme.id} className="design-chip">
              <input form={form} name="themes" type="checkbox" value={theme.id} defaultChecked={checked.includes(theme.id)} />
              {theme.label}
              {theme.active === false && <span className="badge">Archivada</span>}
              {theme.id === numberingTheme?.id && <span className="badge badge--pending">Numeración</span>}
            </label>
          ))}
        </div>
      ) : (
        <p className="field__hint" id={`${id}-empty`}>
          Todavía no hay subcategorías: creá la primera acá abajo.
        </p>
      )}
      <div className="field design-form__new-theme">
        <label htmlFor={`${id}-new`}>Nueva subcategoría</label>
        <input
          id={`${id}-new`}
          form={form}
          name="newTheme"
          type="text"
          maxLength={60}
          autoComplete="off"
          defaultValue={newTheme}
          placeholder="Ej.: Fútbol"
          aria-invalid={Boolean(newError)}
          aria-describedby={[`${id}-new-hint`, newError ? `${id}-new-error` : ""].filter(Boolean).join(" ")}
        />
        <p className="field__hint" id={`${id}-new-hint`}>
          Opcional. Se crea al guardar y queda marcada; si ya existe, se usa esa.
        </p>
        {newError && (
          <p className="field__error" id={`${id}-new-error`}>
            {newError}
          </p>
        )}
      </div>
      {error && (
        <p className="field__error" id={`${id}-error`}>
          {error}
        </p>
      )}
    </fieldset>
  );
}

const NAME_REQUIRED = "Poné un nombre para el diseño.";
const NAME_THEME_REQUIRED = "Elegí la subcategoría que numera el diseño.";

/** Labels compared the way themes are matched on save: case, accents and punctuation aside. */
const themeKey = (label: string) =>
  label
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** The automatic name or the reason a hand-written one is refused (same rules as the server). */
function nameProblem(form: HTMLFormElement, creating: boolean): { field: "name" | "nameThemeId"; message: string } | null {
  const data = new FormData(form);
  if (creating && !String(data.get("nameTheme") ?? "")) return { field: "nameThemeId", message: NAME_THEME_REQUIRED };
  if (data.get("nameMode") === "auto") return null;
  const name = String(data.get("name") ?? "").trim();
  if (!name) return { field: "name", message: NAME_REQUIRED };
  if (!hasAlphanumeric(name)) return { field: "name", message: NAME_NEEDS_ALPHANUMERIC };
  return null;
}

/**
 * The design's name. Creating, the admin picks the theme that numbers the design
 * (or types a new one) and the name shows the next automatic one ("Perros 04"),
 * confirmed on save; typing over it makes it a custom name, which still takes the
 * number. Editing, it shows whether the name is still the generated one and the
 * number the design got when it was created.
 */
function DesignNameField({
  state,
  creating,
  themes,
  nextNames,
  initialName,
  initialSource,
  generatedName,
  loadNumber,
  clientError,
}: {
  state: AdminFormState;
  creating: boolean;
  themes: ThemeOption[];
  /** Creating: the next automatic name per theme id. */
  nextNames: Record<string, string>;
  initialName: string;
  /** Editing: whether the saved name is the generated one. */
  initialSource: NameSource;
  /** Editing: the generated name of the design's number, or null without a number. */
  generatedName: string | null;
  /** Editing: "Perros 03", or null without a number. */
  loadNumber: string | null;
  clientError: { field: "name" | "nameThemeId"; message: string } | null;
}) {
  const id = useId();
  const [themeChoice, setThemeChoice] = useState(state.values?.nameTheme ?? "");
  const [newLabel, setNewLabel] = useState(state.values?.nameNewTheme ?? "");
  const [auto, setAuto] = useState(creating ? (state.values?.nameMode ?? "auto") === "auto" : false);
  const [typed, setTyped] = useState(state.values?.name ?? initialName);

  const trimmedNew = newLabel.trim().replace(/\s+/g, " ");
  const existingNew = trimmedNew ? themes.find((theme) => themeKey(theme.label) === themeKey(trimmedNew)) : undefined;
  const preview =
    themeChoice === NEW_GROUP_OPTION
      ? existingNew
        ? (nextNames[existingNew.id] ?? "")
        : trimmedNew && themeKey(trimmedNew)
          ? autoName(trimmedNew, 1)
          : ""
      : (nextNames[themeChoice] ?? "");
  const value = auto ? preview : typed;
  // Editing: an untouched name keeps its saved source (a renamed theme does not make it custom).
  const isAuto = creating ? auto : typed === initialName ? initialSource === "auto" : generatedName !== null && typed === generatedName;
  const looksAutomatic = !isAuto && value ? automaticLabelOf(value, [...themes.map((theme) => theme.label), ...(trimmedNew ? [trimmedNew] : [])]) : null;

  const themeError = (clientError?.field === "nameThemeId" ? clientError.message : null) ?? state.fields?.nameThemeId;
  const newError = state.fields?.nameNewTheme;
  const nameError = (clientError?.field === "name" ? clientError.message : null) ?? state.fields?.name;
  const hintId = `${id}-name-hint`;

  return (
    <div className="design-form__stack">
      {creating && (
        <div className="field">
          <label htmlFor={`${id}-theme`}>Subcategoría del nombre *</label>
          <select
            id={`${id}-theme`}
            name="nameTheme"
            value={themeChoice}
            onChange={(event) => setThemeChoice(event.currentTarget.value)}
            aria-invalid={Boolean(themeError)}
            aria-describedby={[`${id}-theme-hint`, themeError ? `${id}-theme-error` : ""].filter(Boolean).join(" ")}
          >
            <option value="">Elegí una subcategoría</option>
            {themes.map((theme) => (
              <option key={theme.id} value={theme.id}>
                {theme.label}
              </option>
            ))}
            <option value={NEW_GROUP_OPTION}>Nueva subcategoría…</option>
          </select>
          <p className="field__hint" id={`${id}-theme-hint`}>
            Numera el diseño («Perros 04») y queda marcada entre sus subcategorías.
          </p>
          {themeError && (
            <p className="field__error" id={`${id}-theme-error`}>
              {themeError}
            </p>
          )}
        </div>
      )}
      {creating && themeChoice === NEW_GROUP_OPTION && (
        <div className="field">
          <label htmlFor={`${id}-new-theme`}>Nombre de la nueva subcategoría *</label>
          <input
            id={`${id}-new-theme`}
            name="nameNewTheme"
            type="text"
            maxLength={60}
            autoComplete="off"
            value={newLabel}
            onChange={(event) => setNewLabel(event.currentTarget.value)}
            placeholder="Ej.: Selección Argentina"
            aria-invalid={Boolean(newError)}
            aria-describedby={newError ? `${id}-new-theme-error` : undefined}
          />
          {newError && (
            <p className="field__error" id={`${id}-new-theme-error`}>
              {newError}
            </p>
          )}
        </div>
      )}
      <div className="field">
        <label htmlFor={`${id}-name`}>
          Nombre {creating ? "" : "* "}
          {(creating ? Boolean(value) : true) && (
            <span className={isAuto ? "badge badge--ok" : "badge badge--pending"}>{isAuto ? "Automático" : "Personalizado"}</span>
          )}
        </label>
        {creating && <input type="hidden" name="nameMode" value={auto ? "auto" : "custom"} />}
        <input
          id={`${id}-name`}
          name="name"
          type="text"
          maxLength={120}
          autoComplete="off"
          value={value}
          onChange={(event) => {
            setTyped(event.currentTarget.value);
            setAuto(false);
          }}
          placeholder={creating ? "Elegí la subcategoría para generar el nombre" : undefined}
          aria-invalid={Boolean(nameError)}
          aria-describedby={[hintId, nameError ? `${id}-name-error` : "", looksAutomatic ? `${id}-name-warning` : ""].filter(Boolean).join(" ")}
        />
        <p className="field__hint" id={hintId}>
          {creating
            ? auto
              ? themeChoice === NEW_GROUP_OPTION && !existingNew
                ? "Número estimativo: el definitivo se asigna al guardar. Podés escribir otro nombre; igual toma el número."
                : "Nombre automático: el número se confirma al guardar. Podés escribir otro; igual toma el número."
              : "Nombre propio: el diseño igual toma el próximo número de su subcategoría."
            : loadNumber
              ? `Número de carga: ${loadNumber}. Cambiar el nombre no cambia el número ni la URL.`
              : "Sin número de carga (diseño anterior a los nombres automáticos). Cambiar el nombre no cambia la URL."}
        </p>
        {creating && !auto && preview && (
          <button
            type="button"
            className="link-button"
            onClick={() => {
              setAuto(true);
              setTyped("");
            }}
          >
            Usar el nombre automático ({preview})
          </button>
        )}
        {!creating && generatedName && !isAuto && (
          <button type="button" className="link-button" onClick={() => setTyped(generatedName)}>
            Volver al nombre automático ({generatedName})
          </button>
        )}
        {looksAutomatic && (
          <p className="form-alert" id={`${id}-name-warning`} role="status">
            «{value.trim()}» tiene la forma de un nombre automático de {looksAutomatic}: esa numeración puede generar el mismo nombre más
            adelante. Podés guardarlo igual.
          </p>
        )}
        {nameError && (
          <p className="field__error" id={`${id}-name-error`}>
            {nameError}
          </p>
        )}
      </div>
    </div>
  );
}

/** Data, themes, base products and colors of a design. Creating also takes the file and an optional "publish now". */
export function DesignForm({
  mode,
  designId,
  initial,
  categories,
  themes,
  kindColors,
  nextNames = {},
  generatedName = null,
  loadNumber = null,
  nameSource = "custom",
  numberingTheme = null,
}: {
  mode: "create" | "edit";
  designId?: string;
  initial: DesignFormValues;
  categories: Option[];
  themes: ThemeOption[];
  kindColors: KindColorOptions;
  /** Creating: the next automatic name per theme id (a preview; the number is taken on save). */
  nextNames?: Record<string, string>;
  /** Editing: the generated name of the design's number, or null without a number. */
  generatedName?: string | null;
  /** Editing: the theme and number the design was created with ("Perros 03"), or null. */
  loadNumber?: string | null;
  /** Editing: the saved name's source. */
  nameSource?: NameSource;
  /** Editing: the theme the design was numbered with, shown apart from the current themes. */
  numberingTheme?: { id: string; label: string } | null;
}) {
  const [state, action, pending] = useActionState(mode === "create" ? createDesignAction : updateDesignAction, {});
  const [clientNameError, setClientNameError] = useState<ReturnType<typeof nameProblem>>(null);
  const value = (key: Exclude<keyof DesignFormValues, "kinds" | "colors" | "themeIds">) => state.values?.[key] ?? initial[key];
  const kinds = state.values ? (state.values.kinds.split(",").filter(Boolean) as MockupKind[]) : initial.kinds;
  // After a failed save, what was checked; a kind with every color unchecked stays that way.
  const colors: DesignFormValues["colors"] = state.values
    ? Object.fromEntries(MOCKUP_KINDS.map((kind) => [kind, (state.values?.[`colors-${kind}`] ?? "").split(",").filter(Boolean)]))
    : initial.colors;
  const colorsKey = MOCKUP_KINDS.map((kind) => `${kind}:${(colors[kind] ?? []).join("+")}`).join(",");
  const themeIds = state.values ? (state.values.themes ?? "").split(",").filter(Boolean) : initial.themeIds;
  const newTheme = state.values?.newTheme ?? "";
  const themesKey = `${themes.map((theme) => theme.id).join(",")}|${themeIds.join(",")}|${newTheme}`;
  const categoryOptions = [{ value: "", label: "Sin categoría" }, ...categories];
  return (
    <form
      action={action}
      className="quote-form design-form"
      noValidate
      onSubmit={(event) => {
        // The server checks the same; this keeps a bad name from even being sent.
        const problem = nameProblem(event.currentTarget, mode === "create");
        setClientNameError(problem);
        if (problem) event.preventDefault();
      }}
    >
      <Status state={state} />
      {designId && <input type="hidden" name="designId" value={designId} />}
      <div className="design-form__grid">
        <DesignNameField
          key={`${state.values?.name ?? initial.name}|${state.values?.nameTheme ?? ""}|${state.values?.nameMode ?? ""}`}
          state={state}
          creating={mode === "create"}
          themes={themes}
          nextNames={nextNames}
          initialName={initial.name}
          initialSource={nameSource}
          generatedName={generatedName}
          loadNumber={loadNumber}
          clientError={clientNameError}
        />
        <Field
          name="slug"
          label="URL (slug)"
          state={state}
          defaultValue={value("slug")}
          hint={mode === "create" ? "Vacío = se genera desde el nombre final." : "Cambiarla rompe los enlaces ya compartidos."}
        />
        <div className="design-form__stack">
          <Field name="categoryId" label="Categoría" state={state} defaultValue={value("categoryId")} options={categoryOptions} />
          <Field name="description" label="Descripción" state={state} defaultValue={value("description")} multiline />
        </div>
        <ThemesField key={themesKey} state={state} themes={themes} checked={themeIds} newTheme={newTheme} numberingTheme={numberingTheme} />
      </div>
      <KindsField key={`${kinds.join(",")}|${colorsKey}`} state={state} checked={kinds} colors={colors} kindColors={kindColors} />
      {mode === "create" && (
        <>
          <DesignFileField state={state} label="Archivo del diseño" required />
          <Checkbox
            name="publish"
            label="Publicar ahora"
            defaultChecked={state.values?.publish === "on"}
            hint="Si no, queda en borrador y lo publicás desde su página."
          />
        </>
      )}
      <button type="submit" className="btn btn--coal" disabled={pending}>
        {pending ? "Guardando…" : mode === "create" ? "Crear diseño" : "Guardar cambios"}
      </button>
    </form>
  );
}

export function DesignFileUpload({ designId }: { designId: string }) {
  const [state, action, pending] = useActionState(uploadDesignFileAction, {});
  return (
    <form action={action} className="quote-form design-form" noValidate>
      <Status state={state} />
      <input type="hidden" name="designId" value={designId} />
      <DesignFileField state={state} label="Cambiar archivo" />
      <button type="submit" className="btn btn--coal" disabled={pending}>
        {pending ? "Subiendo…" : "Reemplazar archivo"}
      </button>
    </form>
  );
}

const STATUS_BUTTONS: { status: DesignStatus; label: string }[] = [
  { status: "published", label: "Publicar" },
  { status: "draft", label: "Pasar a borrador" },
  { status: "archived", label: "Archivar" },
];

/** One button per status the design can move to. */
export function DesignStatusForm({ designId, status }: { designId: string; status: DesignStatus }) {
  const [state, action, pending] = useActionState(setDesignStatusAction, {});
  return (
    <form action={action}>
      <Status state={state} />
      <input type="hidden" name="designId" value={designId} />
      <div className="actions">
        {STATUS_BUTTONS.filter((button) => button.status !== status).map((button) => (
          <button
            key={button.status}
            type="submit"
            name="status"
            value={button.status}
            className={button.status === "published" ? "btn btn--coal" : "btn btn--ghost"}
            disabled={pending}
          >
            {button.label}
          </button>
        ))}
      </div>
    </form>
  );
}

export function DeleteDesignForm({ designId, name }: { designId: string; name: string }) {
  const [state, action] = useActionState(deleteDesignAction, {});
  return (
    <form action={action}>
      <Status state={state} />
      <input type="hidden" name="designId" value={designId} />
      <ConfirmButton message={`¿Eliminar el diseño "${name}" y sus archivos? No se puede deshacer.`} className="btn btn--ghost">
        Eliminar diseño
      </ConfirmButton>
    </form>
  );
}
