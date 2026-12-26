import { expect, test } from "@playwright/test";
import { explainResult } from "../src/components/compressor/format";
import type { ImageItem } from "../src/components/compressor/types";
import {
  MAX_PIXELS,
  isAnimatedImage,
  normaliseQuality,
  readImageDimensions,
  shouldRetainOriginal,
  sniffImageType,
} from "../src/lib/image-format";
import {
  createCompressionRequest,
  formatSizeDelta,
  normaliseImageType,
  outputFilename,
  resolveOutputType,
  safeFilename,
  safeStem,
  uniqueFilename,
} from "../src/lib/compression";

test.describe("compression decision helpers", () => {
  test("normalises supported MIME types and trustworthy file extensions", () => {
    expect(normaliseImageType("image/jpg")).toBe("image/jpeg");
    expect(normaliseImageType("", "holiday.AVIF")).toBe("image/avif");
    expect(normaliseImageType("application/octet-stream", "photo.png")).toBe("image/png");
    expect(normaliseImageType("image/svg+xml", "vector.svg")).toBeNull();
    expect(normaliseImageType("image/svg+xml", "disguised.png")).toBeNull();
  });

  test("preserves AVIF in auto mode and lets fixed codecs own their format", () => {
    expect(resolveOutputType("image/avif", "auto", "autopilot")).toBe("image/avif");
    expect(resolveOutputType("image/png", "image/webp", "mozjpeg")).toBe("image/jpeg");

    expect(createCompressionRequest("image/avif", 82, "auto", "autopilot")).toEqual({
      quality: 0.82,
      type: "image/avif",
      engine: "browser",
      autoPilot: true,
    });
  });

  test("creates safe, collision-free ZIP filenames", () => {
    const used = new Set<string>();
    expect(uniqueFilename("photo.jpg", used)).toBe("photo.jpg");
    expect(uniqueFilename("PHOTO.jpg", used)).toBe("PHOTO-2.jpg");
    expect(uniqueFilename("photo.jpg", used)).toBe("photo-3.jpg");
    expect(safeFilename("../unsafe/name.png")).toBe("-unsafe-name.png");
  });

  test("keeps original names when the original file wins", () => {
    expect(outputFilename("already-small.jpeg", "image/jpeg", "original-retained")).toBe(
      "already-small.jpeg",
    );
    expect(outputFilename("large.photo.png", "image/webp", "webp")).toBe(
      "large.photo.webp",
    );
  });

  test("reports larger outputs honestly", () => {
    expect(formatSizeDelta(1_000, 500)).toBe("50% smaller");
    expect(formatSizeDelta(1_000, 1_250)).toBe("25% larger");
    expect(formatSizeDelta(1_000, 1_000)).toBe("Same size");
  });
});

const bytesOf = (...parts: Array<string | number[]>) =>
  Uint8Array.from(
    parts.flatMap((part) =>
      typeof part === "string" ? Array.from(part, (char) => char.charCodeAt(0)) : part,
    ),
  );
const be32 = (value: number) => [value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
const le32 = (value: number) => be32(value).reverse();

test.describe("byte-level image helpers", () => {
  test("sniffs the real format instead of trusting the declared type", () => {
    expect(sniffImageType(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))).toEqual({
      kind: "supported",
      type: "image/jpeg",
    });
    expect(sniffImageType(bytesOf([0x89], "PNG", [13, 10, 26, 10]))).toEqual({
      kind: "supported",
      type: "image/png",
    });
    expect(sniffImageType(bytesOf("RIFF", le32(4), "WEBP"))).toEqual({
      kind: "supported",
      type: "image/webp",
    });
    expect(sniffImageType(bytesOf(be32(24), "ftypavif", be32(0), "avifmif1"))).toEqual({
      kind: "supported",
      type: "image/avif",
    });
    expect(sniffImageType(bytesOf(be32(24), "ftypheic", be32(0), "heicmif1"))).toEqual({
      kind: "unsupported",
      label: "HEIC/HEIF",
    });
    expect(sniffImageType(new Uint8Array())).toEqual({ kind: "unknown" });
    expect(sniffImageType(bytesOf("not a valid image"))).toEqual({ kind: "unknown" });
  });

  test("detects animated PNG, WebP and AVIF", () => {
    const apng = bytesOf([0x89], "PNG", [13, 10, 26, 10], be32(13), "IHDR", new Array(17).fill(0), be32(8), "acTL", new Array(12).fill(0));
    const still = bytesOf([0x89], "PNG", [13, 10, 26, 10], be32(13), "IHDR", new Array(17).fill(0), be32(0), "IDAT", [0, 0, 0, 0]);
    expect(isAnimatedImage(apng, "image/png")).toBe(true);
    expect(isAnimatedImage(still, "image/png")).toBe(false);

    const animWebp = bytesOf("RIFF", le32(30), "WEBP", "VP8X", le32(10), [0x02, 0, 0, 0], new Array(6).fill(0));
    const stillWebp = bytesOf("RIFF", le32(30), "WEBP", "VP8X", le32(10), [0x10, 0, 0, 0], new Array(6).fill(0));
    expect(isAnimatedImage(animWebp, "image/webp")).toBe(true);
    expect(isAnimatedImage(stillWebp, "image/webp")).toBe(false);

    expect(isAnimatedImage(bytesOf(be32(20), "ftypavis", be32(0), "avis"), "image/avif")).toBe(true);
    expect(isAnimatedImage(bytesOf(be32(20), "ftypavif", be32(0), "avif"), "image/avif")).toBe(false);
  });

  test("reads dimensions from headers so oversized images are refused before decoding", () => {
    const png = bytesOf([0x89], "PNG", [13, 10, 26, 10], be32(13), "IHDR", be32(30_000), be32(20_000));
    expect(readImageDimensions(png, "image/png")).toEqual({ width: 30_000, height: 20_000 });
    expect(30_000 * 20_000).toBeGreaterThan(MAX_PIXELS);

    const jpeg = bytesOf([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0x01, 0xe0, 0x02, 0x80]);
    expect(readImageDimensions(jpeg, "image/jpeg")).toEqual({ width: 640, height: 480 });

    const vp8x = bytesOf("RIFF", le32(30), "WEBP", "VP8X", le32(10), [0, 0, 0, 0], [0x0f, 0x27, 0], [0x3f, 0x1f, 0]);
    expect(readImageDimensions(vp8x, "image/webp")).toEqual({ width: 10_000, height: 8_000 });

    const avif = bytesOf(be32(20), "ftypavif", be32(0), be32(20), "ispe", be32(0), be32(4_000), be32(3_000));
    expect(readImageDimensions(avif, "image/avif")).toEqual({ width: 4_000, height: 3_000 });
  });

  test("quality is always a finite fraction", () => {
    expect(normaliseQuality(Number.NaN)).toBe(0.82);
    expect(normaliseQuality(82)).toBe(0.82);
    expect(normaliseQuality(0.5)).toBe(0.5);
    expect(normaliseQuality(-3)).toBe(0.01);
    expect(normaliseQuality(500)).toBe(1);
  });

  test("keeps the original when the requested format did not shrink it, even via fallback", () => {
    expect(shouldRetainOriginal(900, 800, "image/avif", "image/avif")).toBe(true);
    expect(shouldRetainOriginal(700, 800, "image/avif", "image/avif")).toBe(false);
    // Explicit conversion is the user's choice, so a larger result is still delivered.
    expect(shouldRetainOriginal(900, 800, "image/jpeg", "image/png")).toBe(false);
  });
});

test.describe("filename hardening", () => {
  test("neutralises Windows-reserved characters, device names and bidi tricks", () => {
    expect(safeFilename('a:b*c?d"e<f>g|h.png')).toBe("a-b-c-d-e-f-g-h.png");
    expect(safeFilename("CON.png")).toBe("_CON.png");
    expect(safeFilename("lpt1")).toBe("_lpt1");
    expect(safeFilename("holiday\u202Egnp.exe")).not.toMatch(/\u202e/);
  });

  test("caps very long names and keeps the extension", () => {
    const name = `${"x".repeat(400)}.jpg`;
    const safe = safeFilename(name);
    expect(safe.length).toBeLessThanOrEqual(120);
    expect(safe.endsWith(".jpg")).toBe(true);
  });

  test("only strips real image extensions from the stem", () => {
    expect(safeStem("report v1.2")).toBe("report v1.2");
    expect(safeStem("IMG.final.PNG")).toBe("IMG.final");
    expect(outputFilename("scan v1.2", "image/webp", "webp")).toBe("scan v1.2.webp");
  });

  // A large AVIF usually beats the WebP written in its place, which the page cannot then claim.
  test("over the AVIF limit, a kept original is not described as WebP output", () => {
    const item = { status: "done", engineUsed: "original-retained", outputSize: 1000, avifOverLimit: true } as ImageItem;
    expect(explainResult(item)).toBe(
      "AVIF is limited to 40 MP in this build, and WebP was no smaller, so these are your original bytes.",
    );
    expect(explainResult({ ...item, engineUsed: "webp-fallback" })).toBe(
      "AVIF is limited to 40 MP in this build, so WebP was written instead.",
    );
  });
});
