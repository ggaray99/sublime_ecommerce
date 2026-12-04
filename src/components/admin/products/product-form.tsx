"use client";

import { ThemesField, type ThemeOption } from "@/components/admin/design-forms";
import { PRODUCT_KIND_LABELS, PRODUCT_KINDS } from "@/lib/catalog-kinds";
import { createContext, useActionState, useContext, useState, type ReactNode } from "react";
import { createProductAction, updateProductAction } from "@/app/admin/actions";
import { Button, Card, Input, Select, Textarea, type SelectOption } from "@/components/admin/ui";
import type { AdminFormState } from "@/server/admin/guard";
import type { NameSource } from "@/lib/naming";
import { ErrorSummary, fieldId, ProductCheckbox, SavedMessage, useSaveToast } from "./product-form-parts";
import { NewProductNameFields, ProductNameEditField, productNameProblem, type NameProblem } from "./product-name-field";
import styles from "./product-page.module.css";

/** Current values of a product, as the form fields expect them. */
export type ProductFormValues = {
  name: string;
  slug: string;
  description: string;
  categoryId: string;
  theme: string;
  productType: string;
  /** Checked subcategory ids, joined with commas. */
  themeIds: string;
  newTheme: string;
  tags: string;
  details: string;
  featured: boolean;
  catalogCode: string;
  price: string;
  status: string;
};

/** Labels in form order, for the error summary. */
const DATA_LABELS: Record<string, string> = {
  name: "Nombre",
  slug: "URL (slug)",
  price: "Precio",
  description: "Descripción",
  details: "Material y uso",
  status: "Estado",
  categoryId: "Categoría",
  theme: "Subcategoría",
  productType: "Producto",
  themeIds: "Subcategorías",
  newTheme: "Nueva subcategoría",
  tags: "Etiquetas",
  catalogCode: "Código de catálogo",
};

const CREATE_LABELS: Record<string, string> = {
  categoryId: "Categoría",
  newCategory: "Nueva categoría",
  ...DATA_LABELS,
  sku: "SKU",
  initialStock: "Stock inicial",
  file: "Foto principal",
  alt: "Texto alternativo",
};

const STATUS_OPTIONS: SelectOption[] = [
  { value: "draft", label: "Borrador (no se ve en la tienda)" },
  { value: "active", label: "Publicado" },
  { value: "archived", label: "Archivado (baja)" },
];

const ACCEPT = "image/jpeg,image/png,image/webp";
const FILE_HINT = "JPG, PNG o WebP, hasta 50 MB y 600 megapíxeles, mínimo 400 px por lado. Las grandes se achican solas para la tienda.";

type FieldsProps = {
  state: AdminFormState;
  value: (key: keyof ProductFormValues) => string;
  idPrefix: string;
  /** Id of the <form> the fields belong to, when they render outside it. */
  form?: string;
};

/** Name, URL, price, description and material: the "Datos del producto" card. */
function ContentFields({
  state,
  value,
  idPrefix,
  form,
  mode,
  requiresQuote,
  hasOptions,
  nameField,
}: FieldsProps & { mode: "create" | "edit"; requiresQuote: boolean; hasOptions: boolean; nameField: ReactNode }) {
  const error = (key: string) => state.fields?.[key];
  const id = (key: string) => fieldId(idPrefix, key);
  return (
    <>
      {nameField}
      <div className={styles.grid2}>
        <Input
          id={id("slug")}
          form={form}
          name="slug"
          label="URL (slug)"
          defaultValue={value("slug")}
          error={error("slug")}
          hint={mode === "create" ? "Vacío = se genera desde el nombre final." : "Cambiarla rompe los enlaces ya compartidos."}
        />
        {requiresQuote ? (
          <p className={styles.muted}>Producto a pedido: se cotiza en cada encargo, no lleva precio fijo.</p>
        ) : hasOptions ? (
          <>
            <input type="hidden" form={form} name="price" value={value("price")} />
            <p className={styles.muted}>Tiene variantes: el precio de cada una se edita en la sección Variantes.</p>
          </>
        ) : (
          <Input
            id={id("price")}
            form={form}
            name="price"
            label="Precio (ARS)"
            prefix="$"
            inputMode="decimal"
            defaultValue={value("price")}
            error={error("price")}
            hint={mode === "create" ? "En pesos (2500 o 2.500,50). Vacío si es a pedido." : "En pesos, por ejemplo 2500 o 2.500,50."}
          />
        )}
      </div>
      <Textarea id={id("description")} form={form} name="description" label="Descripción" defaultValue={value("description")} error={error("description")} />
      <Textarea
        id={id("details")}
        form={form}
        name="details"
        label="Material y uso"
        hint="Una línea por dato."
        defaultValue={value("details")}
        error={error("details")}
      />
    </>
  );
}

const TYPE_OPTIONS = PRODUCT_KINDS.map((kind) => ({ value: kind, label: PRODUCT_KIND_LABELS[kind] }));

/** Category, product type, subcategories, tags, catalog code and featured: the "Organización" card. */
function OrganizationFields({
  state,
  value,
  idPrefix,
  form,
  categories,
  subcategories,
  featured,
  withCategory = true,
  numberingCategory = null,
}: FieldsProps & {
  categories: SelectOption[];
  subcategories: ThemeOption[];
  featured: boolean;
  /** Creating, the category is chosen with the name (it numbers it). */
  withCategory?: boolean;
  /** Editing a numbered product: the category it was numbered in, shown apart from the current one. */
  numberingCategory?: string | null;
}) {
  const error = (key: string) => state.fields?.[key];
  const id = (key: string) => fieldId(idPrefix, key);
  return (
    <>
      {withCategory && (
        <Select
          id={id("categoryId")}
          form={form}
          name="categoryId"
          label={numberingCategory ? "Categoría actual" : "Categoría"}
          required
          options={categories}
          defaultValue={value("categoryId")}
          error={error("categoryId")}
          hint={
            numberingCategory
              ? `Categoría de numeración (histórica): ${numberingCategory}. No cambia nunca; cambiar la categoría actual no cambia el nombre, el número ni la URL.`
              : undefined
          }
        />
      )}
      {/* The old fixed theme is kept as saved; subcategories replaced it. */}
      <input type="hidden" form={form} name="theme" value={value("theme")} />
      <Select id={id("productType")} form={form} name="productType" label="Producto" required options={TYPE_OPTIONS} defaultValue={value("productType")} error={error("productType")} hint="Con esto se filtra en la tienda." />
      <ThemesField state={state} form={form} themes={subcategories} checked={value("themeIds").split(",").filter(Boolean)} newTheme={value("newTheme")} />
      <Input id={id("tags")} form={form} name="tags" label="Etiquetas" hint="Separadas por coma. Se usan en la búsqueda." defaultValue={value("tags")} error={error("tags")} />
      <Input
        id={id("catalogCode")}
        form={form}
        name="catalogCode"
        label="Código de catálogo"
        hint="Opcional, 3 a 6 dígitos."
        inputMode="numeric"
        defaultValue={value("catalogCode")}
        error={error("catalogCode")}
      />
      <ProductCheckbox id={id("featured")} form={form} name="featured" label="Destacado" hint="Aparece primero y en el inicio." defaultChecked={featured} />
    </>
  );
}

const valuesOf = (state: AdminFormState, initial: ProductFormValues) => ({
  value: (key: keyof ProductFormValues) => state.values?.[key] ?? String(initial[key]),
  featured: state.values ? state.values.featured === "on" : initial.featured,
});

// ---------------------------------------------------------------- Edit

const DATA_FORM_ID = "product-data-form";
const EDIT_PREFIX = "product";

/** A numbered product's name data (odd/tasks/auto-naming.md); null without a number. */
export type ProductNaming = { source: NameSource; generatedName: string; loadNumber: string; categoryLabel: string } | null;

type DataContext = {
  state: AdminFormState;
  pending: boolean;
  initial: ProductFormValues;
  naming: ProductNaming;
  clientError: NameProblem | null;
};
const ProductDataContext = createContext<DataContext | null>(null);

function useProductData(): DataContext {
  const context = useContext(ProductDataContext);
  if (!context) throw new Error("Product data cards need a <ProductDataForm>.");
  return context;
}

/**
 * The updateProductAction form, shared by the "Datos del producto" and
 * "Organización" cards (main and side columns). The <form> holds only the
 * hidden fields; every control joins it with the `form` attribute, so one
 * save sends the same fields as before. The status is sent as it is now: the
 * publication card changes it with its own action.
 */
export function ProductDataForm({
  productId,
  status,
  initial,
  naming = null,
  children,
}: {
  productId: string;
  status: string;
  initial: ProductFormValues;
  naming?: ProductNaming;
  children: ReactNode;
}) {
  const [state, action, pending] = useActionState(updateProductAction, {});
  const [clientError, setClientError] = useState<NameProblem | null>(null);
  useSaveToast(state);
  return (
    <ProductDataContext.Provider value={{ state, pending, initial, naming, clientError }}>
      <form
        id={DATA_FORM_ID}
        action={action}
        noValidate
        onSubmit={(event) => {
          // The server checks the same; this keeps a name without letters or numbers from even being sent.
          const problem = productNameProblem(event.currentTarget, false);
          setClientError(problem);
          if (problem) event.preventDefault();
        }}
      >
        <input type="hidden" name="productId" value={productId} />
        <input type="hidden" name="status" value={status} />
      </form>
      {children}
    </ProductDataContext.Provider>
  );
}

function SaveDataButton({ pending }: { pending: boolean }) {
  return (
    <Button type="submit" form={DATA_FORM_ID} variant="primary" loading={pending}>
      Guardar datos
    </Button>
  );
}

export function ProductDataCard({
  requiresQuote,
  hasOptions,
  categoryLabels,
}: {
  requiresQuote: boolean;
  hasOptions: boolean;
  /** Category labels, for the warning about names shaped like automatic ones. */
  categoryLabels: string[];
}) {
  const { state, pending, initial, naming, clientError } = useProductData();
  const { value } = valuesOf(state, initial);
  return (
    <Card
      section
      id="datos"
      title="Datos del producto"
      footer={
        <div className={styles.saveRow}>
          <SavedMessage state={state} />
          <SaveDataButton pending={pending} />
        </div>
      }
    >
      <ErrorSummary state={state} labels={DATA_LABELS} idPrefix={EDIT_PREFIX} />
      <ContentFields
        state={state}
        value={value}
        idPrefix={EDIT_PREFIX}
        form={DATA_FORM_ID}
        mode="edit"
        requiresQuote={requiresQuote}
        hasOptions={hasOptions}
        nameField={
          <ProductNameEditField
            state={state}
            idPrefix={EDIT_PREFIX}
            form={DATA_FORM_ID}
            initialName={initial.name}
            naming={naming}
            categoryLabels={categoryLabels}
            clientError={clientError}
          />
        }
      />
      <p className={styles.muted}>«Guardar datos» guarda esta sección y Organización.</p>
    </Card>
  );
}

export function ProductOrganizationCard({ categories, subcategories }: { categories: SelectOption[]; subcategories: ThemeOption[] }) {
  const { state, pending, initial, naming } = useProductData();
  const { value, featured } = valuesOf(state, initial);
  return (
    <Card
      section
      id="organizacion"
      title="Organización"
      footer={
        <div className={styles.saveRow}>
          <SaveDataButton pending={pending} />
        </div>
      }
    >
      <OrganizationFields
        state={state}
        value={value}
        idPrefix={EDIT_PREFIX}
        form={DATA_FORM_ID}
        categories={categories}
        subcategories={subcategories}
        featured={featured}
        numberingCategory={naming?.categoryLabel ?? null}
      />
      <p className={styles.muted}>Se guarda junto con Datos del producto.</p>
    </Card>
  );
}

// ---------------------------------------------------------------- Create

const CREATE_PREFIX = "new-product";

/** createProductAction: the same fields as before, grouped in cards over two columns. */
export function NewProductForm({
  initial,
  categories,
  subcategories,
  uploadsEnabled,
  nextNames,
}: {
  initial: ProductFormValues;
  categories: SelectOption[];
  subcategories: ThemeOption[];
  uploadsEnabled: boolean;
  /** The next automatic name per category id (a preview; the number is taken on save). */
  nextNames: Record<string, string>;
}) {
  const [state, action, pending] = useActionState(createProductAction, {});
  const [clientError, setClientError] = useState<NameProblem | null>(null);
  const { value, featured } = valuesOf(state, initial);
  const id = (key: string) => fieldId(CREATE_PREFIX, key);
  const error = (key: string) => state.fields?.[key];

  return (
    <form
      action={action}
      noValidate
      className={styles.layout}
      onSubmit={(event) => {
        // The server checks the same; this keeps a form without a category or with a bad name from even being sent.
        const problem = productNameProblem(event.currentTarget, true, categories);
        setClientError(problem);
        if (problem) event.preventDefault();
      }}
    >
      <div className={styles.main}>
        <Card section id="nuevo-datos" title="Datos del producto">
          <ErrorSummary state={state} labels={CREATE_LABELS} idPrefix={CREATE_PREFIX} />
          <ContentFields
            state={state}
            value={value}
            idPrefix={CREATE_PREFIX}
            mode="create"
            requiresQuote={false}
            hasOptions={false}
            nameField={
              <NewProductNameFields
                key={`${state.values?.categoryId ?? ""}|${state.values?.nameMode ?? ""}|${state.values?.name ?? ""}`}
                state={state}
                idPrefix={CREATE_PREFIX}
                categories={categories}
                nextNames={nextNames}
                clientError={clientError}
              />
            }
          />
        </Card>

        <Card section id="nuevo-alta" title="Alta">
          <ProductCheckbox
            id={id("requiresQuote")}
            name="requiresQuote"
            label="Producto a pedido"
            hint="Se cotiza en cada encargo: sin precio ni stock."
            defaultChecked={state.values?.requiresQuote === "on"}
          />
          <div className={styles.grid2}>
            <Input id={id("sku")} name="sku" label="SKU" hint="Vacío = se genera automáticamente." defaultValue={state.values?.sku ?? ""} error={error("sku")} />
            <Input
              id={id("initialStock")}
              name="initialStock"
              label="Stock inicial"
              hint="Unidades contadas (conteo inicial)."
              inputMode="numeric"
              defaultValue={state.values?.initialStock ?? "0"}
              error={error("initialStock")}
            />
          </div>
        </Card>

        <Card section id="nuevo-foto" title="Foto principal (opcional)">
          {uploadsEnabled ? (
            <div className={styles.grid2}>
              <Input id={id("file")} name="file" type="file" accept={ACCEPT} label="Archivo" hint={FILE_HINT} error={error("file")} />
              <Input
                id={id("alt")}
                name="alt"
                label="Texto alternativo"
                hint="Qué muestra la foto. Vacío = el nombre."
                defaultValue={state.values?.alt ?? ""}
                error={error("alt")}
              />
            </div>
          ) : (
            <p className={styles.muted}>La carga de imágenes no está configurada en este entorno.</p>
          )}
          <p className={styles.muted}>Después de crearlo podés sumar más fotos y elegir la portada. Sin fotos, la tienda muestra la imagen de la categoría.</p>
        </Card>
      </div>

      <div className={styles.side}>
        <Card section id="nuevo-publicacion" title="Publicación">
          <Select
            id={id("status")}
            name="status"
            label="Estado"
            options={STATUS_OPTIONS}
            defaultValue={value("status")}
            error={error("status")}
            hint="Se crea en borrador salvo que elijas otro estado."
          />
        </Card>
        <Card section id="nuevo-organizacion" title="Organización">
          <OrganizationFields
            state={state}
            value={value}
            idPrefix={CREATE_PREFIX}
            categories={categories}
            subcategories={subcategories}
            featured={featured}
            withCategory={false}
          />
        </Card>
        <div className={styles.saveRow}>
          <Button href="/admin/productos" variant="secondary">
            Cancelar
          </Button>
          <Button type="submit" variant="primary" loading={pending}>
            Crear producto
          </Button>
        </div>
      </div>
    </form>
  );
}
