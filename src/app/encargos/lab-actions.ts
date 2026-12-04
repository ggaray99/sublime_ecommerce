"use server";

import { randomBytes } from "node:crypto";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import sharp from "sharp";
import { clientIp, createRateLimiter } from "@/server/auth/rate-limit";
import { getSql } from "@/server/db/client";
import { labUploadLimitRules } from "@/server/lab/limits";
import { MAX_REQUESTS_PER_HOUR, type NewRequestFile } from "@/server/custom-requests/repository";
import { customRequestsAvailable, getCustomRequestRepository } from "@/server/custom-requests/session";
import { parseRequestForm, type RequestForm } from "@/server/custom-requests/validation";
import { getCurrentCustomer } from "@/server/customers/session";
import { deleteMediaFile, saveMediaFile } from "@/server/media/disk";
import { hasPrivateStorage } from "@/server/media/private-files";
import { buildStickerOrder, parseStickerDesigns, TOLERANCE, type BuiltFile } from "@/server/lab/sticker-order";
import { buildTshirtOrder, parseTshirtOrder } from "@/server/lab/tshirt-order";
import { prepareSticker, StickerError } from "@/server/lab/sticker";
import { isUploadId, readLabUpload, storeLabUpload } from "@/server/lab/uploads";
import { estimateSheets } from "@/lib/lab/pricing";
import { formatPrice } from "@/lib/format";
import { getLabPricing } from "@/server/settings/session";

const labAvailable = () => customRequestsAvailable() && hasPrivateStorage();
const UNAVAILABLE = "El Custom Lab todavía no está habilitado en este sitio.";

export type UploadResult = { ok: true; uploadId: string; name: string; widthPx: number; heightPx: number; preview: string } | { ok: false; error: string };

/** Stores one image for the editor (private, temporary) and returns its id. */
export async function uploadLabImageAction(form: FormData): Promise<UploadResult> {
  if (!labAvailable()) return { ok: false, error: UNAVAILABLE };
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return { ok: false, error: "Elegí una imagen." };
  if (!(await createRateLimiter(getSql()).allow(labUploadLimitRules(clientIp(await headers()))))) {
    return { ok: false, error: "Se subieron muchas imágenes en poco tiempo. Esperá unos minutos y probá de nuevo." };
  }
  try {
    const upload = await storeLabUpload(new Uint8Array(await file.arrayBuffer()));
    const { uploadId, widthPx, heightPx, preview } = upload;
    return { ok: true, uploadId, widthPx, heightPx, preview, name: file.name.replace(/\.[^.]+$/, "").slice(0, 80) || "diseño" };
  } catch (error) {
    if (error instanceof StickerError) return { ok: false, error: error.message };
    throw error;
  }
}

export type StickerPreview =
  | { ok: true; image: string; sourceWidthPx: number; sourceHeightPx: number; hadTransparency: boolean; backgroundRemoved: boolean }
  | { ok: false; error: string };

/** The real server result (contour included), small enough to show in the editor. */
export async function previewStickerAction(input: { uploadId: string; sizeCm: number; removeBackground: boolean; tolerance: number }): Promise<StickerPreview> {
  if (!labAvailable()) return { ok: false, error: UNAVAILABLE };
  if (!isUploadId(input.uploadId)) return { ok: false, error: "Volvé a subir la imagen." };
  const bytes = await readLabUpload(input.uploadId);
  if (!bytes) return { ok: false, error: "La imagen ya no está disponible: volvé a subirla." };
  const sizeCm = Math.min(6, Math.max(4, Number(input.sizeCm) || 5));
  const tolerance = Math.min(TOLERANCE.max, Math.max(TOLERANCE.min, Math.round(Number(input.tolerance) || TOLERANCE.default)));
  try {
    const sticker = await prepareSticker(bytes, { sizeCm, removeBackground: input.removeBackground === true, tolerance });
    const small = await sharp(sticker.withContour).resize({ width: 360, height: 360, fit: "inside" }).png().toBuffer();
    return {
      ok: true,
      image: `data:image/png;base64,${small.toString("base64")}`,
      sourceWidthPx: sticker.sourceWidthPx,
      sourceHeightPx: sticker.sourceHeightPx,
      hadTransparency: sticker.hadTransparency,
      backgroundRemoved: sticker.backgroundRemoved,
    };
  } catch (error) {
    if (error instanceof StickerError) return { ok: false, error: error.message };
    throw error;
  }
}

export type LabFormState = { error?: string; fields?: Record<string, string>; values?: Record<string, string> };

/**
 * Places a sticker order: everything is rebuilt from the originals on the
 * server (contour, sheets, plotter PSDs), stored privately and saved as a
 * custom request of kind 'sticker'. Redirects to its private page.
 */
export async function submitStickerOrderAction(_state: LabFormState, form: FormData): Promise<LabFormState> {
  if (!labAvailable()) return { error: UNAVAILABLE };
  const values = Object.fromEntries([...form.entries()].filter(([, v]) => typeof v === "string").map(([k, v]) => [k, String(v)]));
  const designs = parseStickerDesigns(values.designs ?? "");
  if (!designs.ok) return { error: designs.error, values };

  const total = designs.value.reduce((sum, d) => sum + d.quantity, 0);
  const notes = (values.notes ?? "").trim().slice(0, 900);
  const checked = await checkLabForm(values, "Stickers troquelados", total, notes);
  if (checked.error) return checked.error;

  let order;
  try {
    order = await buildStickerOrder(designs.value);
  } catch (error) {
    if (error instanceof StickerError) return { error: error.message, values };
    throw error;
  }

  // The estimate the customer saw, saved with the request (the shop confirms the final price).
  const estimate = estimateSheets(await getLabPricing(), order.sheets);
  if (estimate) {
    order = {
      ...order,
      config: { ...order.config, estimate },
      summary: `${order.summary} Estimado: ${formatPrice(estimate.totalMinor / 100)}${estimate.percent ? ` (−${estimate.percent} % por cantidad)` : ""}.`,
    };
  }
  await saveLabRequest(checked.value!, "sticker", order, notes);
  return {};
}

/** Stores every built file in the request's own private folder and creates the request; cleans up on failure. */
async function saveLabRequest(
  value: RequestForm,
  kind: "sticker" | "tshirt",
  order: { files: BuiltFile[]; config: Record<string, unknown>; summary: string },
  notes: string,
): Promise<never> {
  const folder = `lab/${randomBytes(12).toString("hex")}`;
  const stored: NewRequestFile[] = [];
  let created;
  try {
    for (const file of order.files) {
      const base = file.name.replace(/\.[^.]+$/, "").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "archivo";
      const pathname = await saveMediaFile("private", folder, base, file.extension, file.bytes);
      stored.push({ pathname, originalName: file.name, contentType: file.contentType, sizeBytes: file.bytes.length, role: file.role, width: file.width ?? null, height: file.height ?? null });
    }
    const customer = await getCurrentCustomer().catch(() => null);
    created = await getCustomRequestRepository().create({
      ...value,
      idea: `${order.summary}${notes ? `\n\n${notes}` : ""}`.slice(0, 1500),
      customerId: customer?.id ?? null,
      file: null,
      kind,
      config: order.config,
      files: stored,
    });
  } catch (error) {
    for (const file of stored) await deleteMediaFile("private", file.pathname);
    throw error;
  }
  redirect(`/encargo/${created.id}?t=${created.accessToken}&nuevo=1`);
}

/** Same checks for both editors: honeypot, contact data, idempotency and the hourly limit. */
async function checkLabForm(values: Record<string, string>, productType: string, quantity: number, notes: string) {
  const parsed = parseRequestForm({ ...values, productType, quantity: String(quantity), idea: `Pedido armado en el Custom Lab.${notes ? ` ${notes}` : " Sin comentarios adicionales."}` });
  if (!parsed.ok) {
    return { error: (parsed.bot ? { error: parsed.errors.form } : { fields: parsed.errors as Record<string, string>, error: parsed.errors.form, values }) as LabFormState };
  }
  const repo = getCustomRequestRepository();
  const previous = await repo.findByIdempotencyKey(parsed.value.idempotencyKey);
  if (previous) redirect(`/encargo/${previous.id}?t=${previous.accessToken}`);
  if ((await repo.recentCountByEmail(parsed.value.contactEmail)) >= MAX_REQUESTS_PER_HOUR) {
    return { error: { error: "Recibimos varias solicitudes de este email en la última hora. Probá más tarde o escribinos.", values } as LabFormState };
  }
  return { value: parsed.value };
}

/** Places a T-shirt order: the server rebuilds the mockup and the 300 dpi print from the original. */
export async function submitTshirtOrderAction(_state: LabFormState, form: FormData): Promise<LabFormState> {
  if (!labAvailable()) return { error: UNAVAILABLE };
  const values = Object.fromEntries([...form.entries()].filter(([, v]) => typeof v === "string").map(([k, v]) => [k, String(v)]));
  const order = parseTshirtOrder(values.order ?? "");
  if (!order.ok) return { error: order.error, values };
  const notes = (values.notes ?? "").trim().slice(0, 900);
  const total = order.value.sizes.reduce((sum, s) => sum + s.quantity, 0);
  const checked = await checkLabForm(values, "Remeras e indumentaria", total, notes);
  if (checked.error) return checked.error;
  let built;
  try {
    built = await buildTshirtOrder(order.value);
  } catch (error) {
    if (error instanceof StickerError) return { error: error.message, values };
    throw error;
  }
  await saveLabRequest(checked.value!, "tshirt", built, notes);
  return {};
}
