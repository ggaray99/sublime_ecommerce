import assert from "node:assert/strict";
import { describe, it } from "node:test";
import sharp from "sharp";
import { hasMediaStorage, isStoredImageUrl } from "../src/server/media/public-files.ts";
import { ImageFileError, inspectImage, MAX_IMAGE_BYTES } from "../src/server/media/image-file.ts";
import { prepareImage, WEB_MAX_SIDE } from "../src/server/media/prepare-image.ts";

const image = async (format, width, height, options = {}) =>
  new Uint8Array(
    await sharp({ create: { width, height, channels: 3, background: { r: 200, g: 30, b: 90 } } })
      .toFormat(format, options)
      .toBuffer(),
  );

const rejects = (bytes, pattern) =>
  assert.throws(
    () => inspectImage(bytes),
    (error) => error instanceof ImageFileError && pattern.test(error.message),
  );

describe("image upload validation (type from bytes, size, dimensions)", () => {
  for (const [format, type, extension] of [
    ["jpeg", "image/jpeg", "jpg"],
    ["png", "image/png", "png"],
    ["webp", "image/webp", "webp"],
  ]) {
    it(`reads ${format} type and dimensions from the file itself`, async () => {
      const info = inspectImage(await image(format, 1200, 800));
      assert.deepEqual([info.type, info.extension, info.width, info.height], [type, extension, 1200, 800]);
    });
  }

  it("reads lossless and extended WebP headers", async () => {
    const lossless = inspectImage(await image("webp", 640, 480, { lossless: true }));
    assert.deepEqual([lossless.width, lossless.height], [640, 480]);
    const extended = new Uint8Array(
      await sharp({ create: { width: 900, height: 700, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0.5 } } })
        .webp()
        .toBuffer(),
    );
    assert.deepEqual([inspectImage(extended).width, inspectImage(extended).height], [900, 700]);
  });

  it("reads progressive JPEGs", async () => {
    const info = inspectImage(await image("jpeg", 1000, 1500, { progressive: true }));
    assert.deepEqual([info.width, info.height], [1000, 1500]);
  });

  it("rejects files that are not images even with an image name", () => {
    rejects(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'></svg>"), /Formato no admitido/);
    rejects(new TextEncoder().encode("GIF89a……"), /Formato no admitido/);
    rejects(new Uint8Array(), /Elegí una imagen/);
  });

  it("rejects images that are too small, too large in pixels or in bytes", async () => {
    rejects(await image("png", 300, 900), /al menos 400 px/);
    rejects(await image("png", 40_100, 400), /hasta 40000 px por lado/);
    const huge = new Uint8Array(MAX_IMAGE_BYTES + 1);
    huge.set([0xff, 0xd8, 0xff]);
    rejects(huge, /supera 50 MB/);
  });

  it("stores a small image exactly as uploaded", async () => {
    const bytes = await image("jpeg", 1200, 800);
    const prepared = await prepareImage(bytes);
    assert.equal(prepared.bytes, bytes);
    assert.equal(prepared.info.type, "image/jpeg");
  });

  it("accepts a huge image and stores a light copy for the store", async () => {
    const prepared = await prepareImage(await image("png", 9000, 6000));
    assert.deepEqual([prepared.info.type, prepared.info.width, prepared.info.height], ["image/webp", WEB_MAX_SIDE, 1600]);
    assert.ok(prepared.bytes.length < MAX_IMAGE_BYTES);
    assert.equal(prepared.info.size, prepared.bytes.length);
  });

  it("reports a large image it cannot decode", async () => {
    const broken = (await image("png", 9000, 6000)).subarray(0, 200);
    await assert.rejects(prepareImage(broken), (error) => error instanceof ImageFileError && /No pudimos leer/.test(error.message));
  });

  it("rejects truncated files whose size cannot be read", async () => {
    rejects((await image("png", 800, 800)).subarray(0, 12), /medidas/);
  });
});

describe("media storage guard", () => {
  it("needs MEDIA_ROOT and stays off in production unless enabled", () => {
    assert.equal(hasMediaStorage({}), false);
    assert.equal(hasMediaStorage({ MEDIA_ROOT: "/data/media", SUBLIME_ENV: "staging" }), true);
    assert.equal(hasMediaStorage({ MEDIA_ROOT: "/data/media", SUBLIME_ENV: "production" }), false);
    assert.equal(hasMediaStorage({ MEDIA_ROOT: "/data/media", SUBLIME_ENV: "production", SUBLIME_MEDIA_IN_PRODUCTION: "enabled" }), true);
  });

  it("only treats uploaded /media/ photos as deletable files", () => {
    assert.equal(isStoredImageUrl("/media/productos/p1/imagen-ab12.webp"), true);
    assert.equal(isStoredImageUrl("/demo/products/remera-1.webp"), false);
    assert.equal(isStoredImageUrl("https://abc123.public.blob.vercel-storage.com/productos/p1/imagen-x.webp"), false);
    assert.equal(isStoredImageUrl("/media/../etc/passwd"), false);
  });
});
