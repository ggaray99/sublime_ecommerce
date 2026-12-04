import sharp from "sharp";
import { withImageSlot } from "../images/large.ts";
import { ImageFileError, inspectImage, MAX_IMAGE_PIXELS, type ImageInfo } from "./image-file.ts";

/** Photos above these are stored as a smaller copy: the store never needs more. */
const KEEP_MAX_BYTES = 4 * 1024 * 1024;
const KEEP_MAX_SIDE = 4000;
export const WEB_MAX_SIDE = 2400;

/** Validates a product or category photo and returns what to store: the upload itself, or its light WebP copy. */
export async function prepareImage(bytes: Uint8Array): Promise<{ bytes: Uint8Array; info: ImageInfo }> {
  const info = inspectImage(bytes);
  if (info.size <= KEEP_MAX_BYTES && Math.max(info.width, info.height) <= KEEP_MAX_SIDE) return { bytes, info };
  try {
    const { data, info: output } = await withImageSlot(() =>
      sharp(bytes, { limitInputPixels: MAX_IMAGE_PIXELS, sequentialRead: true })
        .rotate()
        .resize(WEB_MAX_SIDE, WEB_MAX_SIDE, { fit: "inside", withoutEnlargement: true })
        .webp({ quality: 85 })
        .toBuffer({ resolveWithObject: true }),
    );
    return { bytes: data, info: { type: "image/webp", extension: "webp", width: output.width, height: output.height, size: data.length } };
  } catch {
    throw new ImageFileError("No pudimos leer la imagen. Probá exportarla de nuevo como JPG, PNG o WebP.");
  }
}
