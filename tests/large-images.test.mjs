// Inputs far above print size (hundreds of megapixels) are accepted and handled on a bounded working copy.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import sharp from "sharp";
import { prepareDesignFile } from "../src/server/designs/files.ts";
import { WORKING_MAX_PIXELS, withImageSlot, workingImage } from "../src/server/images/large.ts";
import { prepareSticker } from "../src/server/lab/sticker.ts";
import { buildTshirtOrder, parseTshirtOrder } from "../src/server/lab/tshirt-order.ts";
import { storeLabUpload } from "../src/server/lab/uploads.ts";

/** 9000 × 6000 (54 MP, wider than the old 8000 px cap): a red square on a transparent canvas. */
const art = () =>
  sharp({ create: { width: 9000, height: 6000, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: { create: { width: 4000, height: 4000, channels: 4, background: "#e11d48" } }, gravity: "centre" }])
    .png()
    .toBuffer();

describe("large images", () => {
  let big;
  let root;
  const previous = process.env.MEDIA_ROOT;
  before(async () => {
    big = await art();
    root = await mkdtemp(join(tmpdir(), "sublime-large-"));
    process.env.MEDIA_ROOT = root;
  });
  after(async () => {
    if (previous === undefined) delete process.env.MEDIA_ROOT;
    else process.env.MEDIA_ROOT = previous;
    await rm(root, { recursive: true, force: true });
  });

  it("keeps a design's full resolution for production", async () => {
    const design = await prepareDesignFile(big);
    assert.deepEqual([design.width, design.height, design.opaque], [9000, 6000, false]);
    const meta = await sharp(design.source, { limitInputPixels: false }).metadata();
    assert.deepEqual([meta.width, meta.height], [9000, 6000]);
  });

  it("still warns about a large design without transparency", async () => {
    const opaque = await sharp({ create: { width: 7000, height: 7000, channels: 3, background: "#123456" } }).png().toBuffer();
    const design = await prepareDesignFile(opaque);
    assert.equal(design.opaque, true);
    assert.match(design.warning, /fondo transparente/);
  });

  it("processes on a bounded copy and leaves small images untouched", async () => {
    const meta = await sharp(await workingImage(big)).metadata();
    assert.ok(meta.width * meta.height <= WORKING_MAX_PIXELS);
    assert.ok(Math.abs(meta.width / meta.height - 1.5) < 0.01);
    const small = await sharp({ create: { width: 100, height: 100, channels: 4, background: "#000" } }).png().toBuffer();
    assert.equal(await workingImage(small), small);
  });

  it("runs heavy jobs one at a time, also after one fails", async () => {
    const seen = [];
    const job = (id, fail) => () =>
      new Promise((resolve, reject) => {
        seen.push(`start ${id}`);
        setTimeout(() => {
          seen.push(`end ${id}`);
          if (fail) reject(new Error("boom"));
          else resolve(id);
        }, 5);
      });
    const [a, b] = await Promise.allSettled([withImageSlot(job("a", true)), withImageSlot(job("b"))]);
    assert.deepEqual([a.status, b.value], ["rejected", "b"]);
    assert.deepEqual(seen, ["start a", "end a", "start b", "end b"]);
  });

  it("takes a large upload in the Custom Lab: preview, shirt files and sticker", async () => {
    const upload = await storeLabUpload(big);
    assert.deepEqual([upload.widthPx, upload.heightPx], [9000, 6000]);
    assert.match(upload.preview, /^data:image\/webp;base64,/);
    const order = parseTshirtOrder(
      JSON.stringify({ color: "black", prints: [{ side: "front", design: { source: "upload", uploadId: upload.uploadId, name: "grande" }, placement: { scale: 0.6, x: 0.5, y: 0.4 } }], sizes: [{ size: "M", quantity: 1 }] }),
    );
    const built = await buildTshirtOrder(order.value);
    assert.equal(built.files.find((f) => f.role === "original").bytes.length, big.length, "the shop receives the file as uploaded");
    const sticker = await prepareSticker(big, { sizeCm: 5, removeBackground: false });
    assert.ok(sticker.widthPx > 0 && sticker.dpi >= 300);
  });
});
