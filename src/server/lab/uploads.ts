import sharp, { type Metadata } from "sharp";
import { MAX_INPUT_PIXELS, workingImage } from "../images/large.ts";
import { pruneMediaFolder, readMediaFile, saveMediaFile } from "../media/disk.ts";
import { MAX_UPLOAD_BYTES, StickerError } from "./sticker.ts";

/**
 * Temporary Custom Lab uploads. The editor uploads each image once and then asks
 * for previews by id; the final order copies what it uses into the request's own
 * folder. They live in the private area (never public) and expire after a day.
 */
const FOLDER = "lab-tmp";
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const UPLOAD_ID = /^lab-tmp\/original-[0-9a-f]{24}\.(png|jpg|webp)$/;

export const isUploadId = (value: unknown): value is string => typeof value === "string" && UPLOAD_ID.test(value);

const EXTENSION: Record<string, string> = { png: "png", jpeg: "jpg", webp: "webp" };

/** `widthPx`/`heightPx` are the upright original; `preview` is a small data URL, so the browser never decodes it. */
export type LabUpload = { uploadId: string; widthPx: number; heightPx: number; format: string; preview: string };

export async function storeLabUpload(bytes: Uint8Array): Promise<LabUpload> {
  if (!bytes.length) throw new StickerError("El archivo está vacío.");
  if (bytes.length > MAX_UPLOAD_BYTES) throw new StickerError("La imagen supera los 15 MB.");
  let meta: Metadata;
  try {
    meta = await sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
  } catch {
    throw new StickerError("No pudimos leer la imagen: subí un PNG, JPG o WebP de hasta 600 megapíxeles.");
  }
  const extension = meta.format ? EXTENSION[meta.format] : undefined;
  if (!extension || !meta.width || !meta.height) throw new StickerError("Formato no admitido: subí un PNG, JPG o WebP.");
  let preview: Buffer;
  try {
    preview = await sharp(await workingImage(bytes)).rotate().resize(1200, 1200, { fit: "inside", withoutEnlargement: true }).webp({ quality: 85 }).toBuffer();
  } catch {
    throw new StickerError("No pudimos leer la imagen: subí un PNG, JPG o WebP.");
  }
  await pruneMediaFolder("private", FOLDER, MAX_AGE_MS);
  const uploadId = await saveMediaFile("private", FOLDER, "original", extension, bytes);
  const turned = (meta.orientation ?? 1) >= 5;
  return {
    uploadId,
    widthPx: turned ? meta.height : meta.width,
    heightPx: turned ? meta.width : meta.height,
    format: extension,
    preview: `data:image/webp;base64,${preview.toString("base64")}`,
  };
}

export async function readLabUpload(uploadId: string): Promise<Buffer | null> {
  return isUploadId(uploadId) ? readMediaFile("private", uploadId) : null;
}
