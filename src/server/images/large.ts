import sharp from "sharp";

/**
 * Print artwork can be hundreds of megapixels. Streaming steps (re-encoding,
 * resizing) handle that, but anything that needs raw pixels costs 4 bytes each,
 * so those steps run on a working copy, and heavy jobs run one at a time.
 */
export const MAX_INPUT_PIXELS = 600_000_000;
/** Far above any print size we produce: a 28 × 35 cm shirt at 300 dpi is under 14 MP. */
export const WORKING_MAX_PIXELS = 40_000_000;

let queue: Promise<unknown> = Promise.resolve();

/** Runs heavy image jobs one after another so their memory peaks never add up. */
export function withImageSlot<T>(job: () => Promise<T>): Promise<T> {
  const result = queue.then(job);
  queue = result.catch(() => undefined);
  return result;
}

/** The same bytes when they are small enough; otherwise an upright PNG of at most WORKING_MAX_PIXELS. */
export async function workingImage<T extends Uint8Array>(bytes: T): Promise<T | Buffer> {
  const { width = 0, height = 0, orientation = 1 } = await sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
  if (width * height <= WORKING_MAX_PIXELS) return bytes;
  const scale = Math.sqrt(WORKING_MAX_PIXELS / (width * height));
  // EXIF orientations 5 to 8 swap the sides once the image is turned upright.
  const upright = orientation >= 5 ? height : width;
  return withImageSlot(() =>
    sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS, sequentialRead: true })
      .rotate()
      .resize({ width: Math.floor(upright * scale) })
      .png()
      .toBuffer(),
  );
}
