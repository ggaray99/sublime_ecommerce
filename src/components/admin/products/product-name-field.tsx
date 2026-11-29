"use client";

import { useState } from "react";
import { Badge, Button, Input, Select, type SelectOption } from "@/components/admin/ui";
import { automaticLabelOf, autoName, hasAlphanumeric, NAME_NEEDS_ALPHANUMERIC, NEW_CATEGORY_OPTION, type NameSource } from "@/lib/naming";
import type { AdminFormState } from "@/server/admin/guard";
import { fieldId } from "./product-form-parts";
import styles from "./product-page.module.css";

/**
 * The product's name with automatic numbering per category (odd/tasks/auto-naming.md).
 * Creating, the admin picks the category first (or types a new one) and the name shows
 * the next automatic one ("Remeras 04"), confirmed on save; typing over it makes it a
 * custom name, which still takes the number. Editing, it shows whether the name is
 * still the generated one and the number the product got when it was created.
 */

const NAME_REQUIRED = "Completá el nombre.";
const CATEGORY_REQUIRED = "Elegí una categoría.";
const NEW_CATEGORY_REQUIRED = "Escribí el nombre de la nueva categoría.";

/** A category id as /admin/categorias derives it from a label ("Tazas grandes" → "tazas-grandes"). */
const categoryKey = (label: string) =>
  label
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");

export type NameProblem = { field: "name" | "categoryId" | "newCategory"; message: string };

/** What keeps the form from being sent (the server checks the same). */
export function productNameProblem(form: HTMLFormElement, creating: boolean, categories: SelectOption[] = []): NameProblem | null {
  const data = new FormData(form);
  if (creating) {
    const category = String(data.get("categoryId") ?? "");
    if (!category) return { field: "categoryId", message: CATEGORY_REQUIRED };
    if (category === NEW_CATEGORY_OPTION) {
      const label = String(data.get("newCategory") ?? "").trim();
      if (!label) return { field: "newCategory", message: NEW_CATEGORY_REQUIRED };
      const existing = categories.find((option) => option.value === categoryKey(label));
      if (existing) return { field: "newCategory", message: `Ya existe la categoría «${existing.label}»: elegila de la lista.` };
    }
    if (data.get("nameMode") === "auto") return null;
  }
  const name = String(data.get("name") ?? "").trim();
  if (!name) return { field: "name", message: NAME_REQUIRED };
  if (!hasAlphanumeric(name)) return { field: "name", message: NAME_NEEDS_ALPHANUMERIC };
  return null;
}

function NameBadge({ auto }: { auto: boolean }) {
  return <Badge tone={auto ? "success" : "info"}>{auto ? "Automático" : "Personalizado"}</Badge>;
}

function AutomaticWarning({ id, value, label }: { id: string; value: string; label: string }) {
  return (
    <p className={styles.nameWarning} id={id} role="status">
      «{value.trim()}» tiene la forma de un nombre automático de {label}: esa numeración puede generar el mismo nombre más adelante. Podés
      guardarlo igual.
    </p>
  );
}

/** Creating: category (or a new one), then the name with its preview. */
export function NewProductNameFields({
  state,
  idPrefix,
  categories,
  nextNames,
  clientError,
}: {
  state: AdminFormState;
  idPrefix: string;
  categories: SelectOption[];
  /** The next automatic name per category id (a preview; the number is taken on save). */
  nextNames: Record<string, string>;
  clientError: NameProblem | null;
}) {
  const id = (key: string) => fieldId(idPrefix, key);
  const [choice, setChoice] = useState(state.values?.categoryId ?? "");
  const [newLabel, setNewLabel] = useState(state.values?.newCategory ?? "");
  const [auto, setAuto] = useState((state.values?.nameMode ?? "auto") === "auto");
  const [typed, setTyped] = useState(state.values?.name ?? "");

  const trimmedNew = newLabel.trim().replace(/\s+/g, " ");
  const creatingCategory = choice === NEW_CATEGORY_OPTION;
  const preview = creatingCategory
    ? trimmedNew && hasAlphanumeric(trimmedNew)
      ? autoName(trimmedNew, 1)
      : ""
    : (nextNames[choice] ?? "");
  const value = auto ? preview : typed;
  // Hidden categories read "X (oculta)" in the list; the name is numbered with "X".
  const labels = [...categories.map((option) => option.label.replace(/ \(oculta\)$/, "")), ...(creatingCategory && trimmedNew ? [trimmedNew] : [])];
  const looksAutomatic = !auto && value ? automaticLabelOf(value, labels) : null;
  const error = (field: NameProblem["field"]) => (clientError?.field === field ? clientError.message : null) ?? state.fields?.[field];
  const warningId = `${id("name")}-warning`;

  return (
    <>
      <Select
        id={id("categoryId")}
        name="categoryId"
        label="Categoría"
        required
        placeholder="Elegí una categoría"
        options={[...categories, { value: NEW_CATEGORY_OPTION, label: "Nueva categoría…" }]}
        value={choice}
        onChange={(event) => setChoice(event.currentTarget.value)}
        error={error("categoryId")}
        hint="Numera el nombre del producto («Remeras 04»). Después podés cambiarla: el número no cambia."
      />
      {creatingCategory && (
        <Input
          id={id("newCategory")}
          name="newCategory"
          label="Nombre de la nueva categoría"
          required
          maxLength={80}
          autoComplete="off"
          placeholder="Ej.: Tazas"
          value={newLabel}
          onChange={(event) => setNewLabel(event.currentTarget.value)}
          error={error("newCategory")}
          hint="Se crea al guardar el producto, visible y al final del orden, igual que desde Categorías."
        />
      )}
      <div className={styles.nameField}>
        <input type="hidden" name="nameMode" value={auto ? "auto" : "custom"} />
        <Input
          id={id("name")}
          name="name"
          label={
            <span className={styles.nameLabel}>
              Nombre {value && <NameBadge auto={auto} />}
            </span>
          }
          maxLength={120}
          autoComplete="off"
          placeholder="Elegí la categoría para generar el nombre"
          value={value}
          onChange={(event) => {
            setTyped(event.currentTarget.value);
            setAuto(false);
          }}
          aria-describedby={looksAutomatic ? warningId : undefined}
          error={error("name")}
          hint={
            !auto
              ? "Nombre propio: el producto igual toma el próximo número de su categoría."
              : creatingCategory
                ? "Número estimativo: el definitivo se asigna al guardar. Podés escribir otro nombre; igual toma el número."
                : "Nombre automático: el número se confirma al guardar. Podés escribir otro; igual toma el número."
          }
        />
        {!auto && preview && (
          <div>
            <Button
              variant="tertiary"
              size="sm"
              className={styles.nameAction}
              onClick={() => {
                setAuto(true);
                setTyped("");
              }}
            >
              Usar el nombre automático ({preview})
            </Button>
          </div>
        )}
        {looksAutomatic && <AutomaticWarning id={warningId} value={value} label={looksAutomatic} />}
      </div>
    </>
  );
}

/** Editing: the name, whether it is still the generated one, and the product's load number. */
export function ProductNameEditField({
  state,
  idPrefix,
  form,
  initialName,
  naming,
  categoryLabels,
  clientError,
}: {
  state: AdminFormState;
  idPrefix: string;
  form: string;
  initialName: string;
  /** Null for products created without a number. */
  naming: { source: NameSource; generatedName: string; loadNumber: string } | null;
  /** Category labels, for the warning about names shaped like automatic ones. */
  categoryLabels: string[];
  clientError: NameProblem | null;
}) {
  const id = fieldId(idPrefix, "name");
  const [typed, setTyped] = useState(state.values?.name ?? initialName);
  // An untouched name keeps its saved source (a renamed category does not make it custom).
  const isAuto = naming !== null && (typed === initialName ? naming.source === "auto" : typed === naming.generatedName);
  const looksAutomatic = naming && !isAuto && typed ? automaticLabelOf(typed, categoryLabels) : null;
  const warningId = `${id}-warning`;
  return (
    <div className={styles.nameField}>
      <Input
        id={id}
        form={form}
        name="name"
        label={
          <span className={styles.nameLabel}>
            Nombre {naming && <NameBadge auto={isAuto} />}
          </span>
        }
        required
        maxLength={120}
        value={typed}
        onChange={(event) => setTyped(event.currentTarget.value)}
        aria-describedby={looksAutomatic ? warningId : undefined}
        error={(clientError?.field === "name" ? clientError.message : null) ?? state.fields?.name}
        hint={
          naming
            ? `Número de carga: ${naming.loadNumber}. Cambiar el nombre o la categoría no cambia el número ni la URL.`
            : "Sin número de carga: no se creó con numeración automática (producto anterior, copia, planilla o API)."
        }
      />
      {naming && !isAuto && (
        <div>
          <Button variant="tertiary" size="sm" className={styles.nameAction} onClick={() => setTyped(naming.generatedName)}>
            Volver al nombre automático ({naming.generatedName})
          </Button>
        </div>
      )}
      {looksAutomatic && <AutomaticWarning id={warningId} value={typed} label={looksAutomatic} />}
    </div>
  );
}
