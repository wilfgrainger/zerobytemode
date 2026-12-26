/**
 * ZeroByteMode local compression worker. Every output format is encoded by ZeroByteMode's
 * Rust engine (engine/, built to src/engine-wasm/ by `npm run build:engine`), one WebAssembly
 * module per format, loaded only when a job needs it. The browser decodes images and its
 * native encoders are the fallback.
 */

import {
  MAX_AVIF_PIXELS,
  MAX_PIXELS,
  SNIFF_BYTES,
  isAnimatedImage,
  normaliseQuality,
  readImageDimensions,
  shouldRetainOriginal,
  sniffImageType,
} from "../lib/image-format";
import { RUST_LOSSLESS_QUALITY, chooseAutoPilotPng } from "../lib/rust-engine";

type SupportedImageType = "image/jpeg" | "image/png" | "image/webp" | "image/avif";
type CompressionEngine = "browser" | "mozjpeg" | "oxipng" | "webp" | "avif" | "rust";

/** One side of an Auto-pilot comparison: an `engineUsed` id and the size of its output. */
interface EngineCandidate {
  engine: string;
  size: number;
}

/** Facts about a Rust engine result, reported alongside the blob. */
interface EngineDetail {
  colours: number;
  psnr: number;
  lossless: boolean;
  /** Auto-pilot only: the lossless PNG it was compared with. */
  comparedWith?: EngineCandidate;
  /** Auto-pilot only: which result was kept. */
  kept?: "rust" | "lossless";
  /**
   * Auto-pilot only: both PNGs that were encoded, so the size of the discarded one is never
   * lost. The winner is the one Auto-pilot chose; if it is still no smaller than the input,
   * the original file is kept and `engineUsed` says "original-retained".
   */
  winner?: EngineCandidate;
  loser?: EngineCandidate;
}

interface CompressionMessage {
  file: File;
  quality: number;
  type: SupportedImageType;
  id: string;
  engine: CompressionEngine;
  autoPilot: boolean;
}

const SUPPORTED_TYPES = new Set<SupportedImageType>([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
]);

function normaliseType(type: string): SupportedImageType | null {
  const lower = type.toLowerCase();
  const canonical = lower === "image/jpg" ? "image/jpeg" : lower;
  return SUPPORTED_TYPES.has(canonical as SupportedImageType)
    ? (canonical as SupportedImageType)
    : null;
}

/** Auto-pilot picks the Rust encoder for the output format. */
function selectAutoPilotEngine(outputType: SupportedImageType, quality: number): CompressionEngine {
  // PNG output: try the palette encoder against the lossless one (see compressPngAutoPilot).
  if (outputType === "image/png") return quality >= RUST_LOSSLESS_QUALITY ? "oxipng" : "rust";
  if (outputType === "image/jpeg") return "mozjpeg";
  if (outputType === "image/webp") return "webp";
  return "avif";
}

function assertDimensions(width: number, height: number) {
  if (!width || !height) throw new Error("This image has no pixels to compress.");
  if (width * height > MAX_PIXELS) {
    throw new Error(
      `This image is too large to compress in the browser (${width}×${height}, limit ${Math.round(MAX_PIXELS / 1_000_000)} megapixels).`,
    );
  }
}

/** Decode with EXIF orientation applied so output pixels are upright. */
function decode(file: Blob): Promise<ImageBitmap> {
  return createImageBitmap(file, { imageOrientation: "from-image" });
}

/**
 * Draw the bitmap on a canvas. JPEG has no alpha channel, so transparent
 * pixels are composited onto white rather than left to encode as black.
 */
function drawToCanvas(
  bitmap: ImageBitmap,
  flattenAlpha: boolean,
  willReadFrequently: boolean,
): OffscreenCanvasRenderingContext2D {
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext("2d", willReadFrequently ? { willReadFrequently } : undefined);
  if (!context) throw new Error("Could not get canvas context");
  if (flattenAlpha) {
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, bitmap.width, bitmap.height);
  }
  context.drawImage(bitmap, 0, 0);
  return context;
}

async function getImageData(file: Blob, flattenAlpha: boolean): Promise<ImageData> {
  const bitmap = await decode(file);
  try {
    assertDimensions(bitmap.width, bitmap.height);
    const context = drawToCanvas(bitmap, flattenAlpha, true);
    return context.getImageData(0, 0, bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
}

async function browserEncode(
  file: Blob,
  mimeType: SupportedImageType,
  quality: number,
): Promise<Blob> {
  const bitmap = await decode(file);
  try {
    assertDimensions(bitmap.width, bitmap.height);
    const context = drawToCanvas(bitmap, mimeType === "image/jpeg", false);
    const blob = await context.canvas.convertToBlob({ type: mimeType, quality });
    if (blob.type !== mimeType) {
      throw new Error(`This browser cannot encode ${mimeType.replace("image/", "").toUpperCase()}`);
    }
    return blob;
  } finally {
    bitmap.close();
  }
}

// Engine ids ("mozjpeg", "oxipng", "webp", "avif") are stable identifiers used by the page and
// the tests. The encoders behind them are Rust; engineLabel() in src/lib/compression.ts names them.
const modules = {
  png: () => import("../engine-wasm/zbm_png.js"),
  jpeg: () => import("../engine-wasm/zbm_jpeg.js"),
  webp: () => import("../engine-wasm/zbm_webp.js"),
  avif: () => import("../engine-wasm/zbm_avif.js"),
};

type Codec = keyof typeof modules;
type Modules = { [C in Codec]: Awaited<ReturnType<(typeof modules)[C]>> };

const loaded: Partial<{ [C in Codec]: Promise<Modules[C]> }> = {};

/** Load one codec module once. Its .wasm is a same-origin asset emitted by the build. */
function loadCodec<C extends Codec>(codec: C): Promise<Modules[C]> {
  let pending = loaded[codec] as Promise<Modules[C]> | undefined;
  if (!pending) {
    pending = (modules[codec]() as Promise<Modules[C]>).then(async (engine) => {
      await engine.default();
      return engine;
    });
    pending.catch(() => {
      delete loaded[codec];
    });
    (loaded as Record<Codec, Promise<unknown>>)[codec] = pending;
  }
  return pending;
}

/** Above this many pixels the module is replaced after the job, returning its memory. */
const RECYCLE_PIXELS = 12_000_000;

/**
 * Run one encode in a codec module. A trap (panic or out of memory) leaves the module in an
 * unknown state, so it is replaced before the next job. `encode` must copy everything it
 * needs out of the module before returning.
 */
async function withCodec<C extends Codec, T>(
  codec: C,
  imageData: ImageData,
  encode: (engine: Modules[C], pixels: Uint8Array) => T,
): Promise<T> {
  const engine = await loadCodec(codec);
  const pixels = new Uint8Array(imageData.data.buffer, imageData.data.byteOffset, imageData.data.byteLength);
  let trapped = false;
  try {
    return encode(engine, pixels);
  } catch (error) {
    trapped = error instanceof WebAssembly.RuntimeError || error instanceof RangeError;
    throw error;
  } finally {
    if (trapped || imageData.width * imageData.height > RECYCLE_PIXELS) engine.__wbg_reset_state();
  }
}

const toBlob = (bytes: Uint8Array, type: SupportedImageType) => new Blob([bytes as BlobPart], { type });

/** Quality as the engine takes it: a whole number from 1 to 100. */
const percent = (quality: number) => Math.max(1, Math.round(quality * 100));

async function rustEncodeJpeg(imageData: ImageData, quality: number): Promise<Blob> {
  const { width, height } = imageData;
  const bytes = await withCodec("jpeg", imageData, (engine, pixels) =>
    engine.encodeJpeg(pixels, width, height, percent(quality)),
  );
  return toBlob(bytes, "image/jpeg");
}

/** Lossy WebP, or lossless at quality 100. */
async function rustEncodeWebp(imageData: ImageData, quality: number) {
  const { width, height } = imageData;
  const lossless = percent(quality) >= 100;
  const bytes = await withCodec("webp", imageData, (engine, pixels) =>
    lossless
      ? engine.encodeWebpLossless(pixels, width, height)
      : engine.encodeWebp(pixels, width, height, percent(quality)),
  );
  return { blob: toBlob(bytes, "image/webp"), engineUsed: lossless ? "webp-lossless" : "webp" };
}

/** The AVIF encoder's size limit, told apart from a failure so the page can say which it was. */
class AvifLimitError extends Error {}

async function rustEncodeAvif(imageData: ImageData, quality: number): Promise<Blob> {
  const { width, height } = imageData;
  if (width * height > MAX_AVIF_PIXELS) {
    throw new AvifLimitError(
      `AVIF is limited to ${MAX_AVIF_PIXELS / 1_000_000} MP in this build (this image is ${width}×${height}). Choose another format.`,
    );
  }
  const bytes = await withCodec("avif", imageData, (engine, pixels) =>
    engine.encodeAvif(pixels, width, height, percent(quality)),
  );
  return toBlob(bytes, "image/avif");
}

/** Palette PNG (or exact PNG, see engine/src/png) with what the engine says about it. */
function rustEncodePng(imageData: ImageData, quality: number): Promise<{ blob: Blob; detail: EngineDetail }> {
  const { width, height } = imageData;
  return withCodec("png", imageData, (engine, pixels) => {
    const output = engine.compressPng(pixels, width, height, percent(quality), true);
    try {
      return {
        blob: toBlob(output.takeBytes(), "image/png"),
        detail: { colours: output.colours, psnr: output.psnr, lossless: output.lossless },
      };
    } finally {
      output.free();
    }
  });
}

function rustLosslessPng(imageData: ImageData): Promise<Blob> {
  const { width, height } = imageData;
  return withCodec("png", imageData, (engine, pixels) => {
    const output = engine.optimisePngLossless(pixels, width, height);
    try {
      return toBlob(output.takeBytes(), "image/png");
    } finally {
      output.free();
    }
  });
}

const rustEngineUsed = (detail: EngineDetail) => (detail.lossless ? "rust-lossless" : "rust");

/** Lossless PNG: the Rust writer, or the browser's PNG encoder if it fails. */
async function losslessPng(file: Blob, imageData: ImageData, quality: number) {
  try {
    return { blob: await rustLosslessPng(imageData), engineUsed: "oxipng" };
  } catch (error) {
    console.warn("[ZeroByteMode] Lossless PNG encoder failed; using browser PNG encoder", error);
    return { blob: await browserEncode(file, "image/png", quality), engineUsed: "browser-png-fallback" };
  }
}

/**
 * Auto-pilot PNG: encode with the palette engine and with the lossless one from the same
 * decoded pixels, then keep the palette PNG only when chooseAutoPilotPng says it has earned it.
 */
async function compressPngAutoPilot(
  file: Blob,
  quality: number,
  postLog: (message: string) => void,
): Promise<{ blob: Blob; engineUsed: string; engineDetail?: EngineDetail }> {
  const imageData = await getImageData(file, false);
  let candidate: { blob: Blob; detail: EngineDetail } | null = null;
  try {
    candidate = await rustEncodePng(imageData, quality);
  } catch (error) {
    console.warn("[ZeroByteMode] Rust engine failed; using lossless PNG", error);
  }
  const lossless = await losslessPng(file, imageData, quality);
  if (!candidate) return lossless;

  const { blob, detail } = candidate;
  const choice = chooseAutoPilotPng({ size: blob.size, psnr: detail.psnr, lossless: detail.lossless }, lossless.blob.size, quality);
  const palette: EngineCandidate = { engine: rustEngineUsed(detail), size: blob.size };
  const exact: EngineCandidate = { engine: lossless.engineUsed, size: lossless.blob.size };
  const engineDetail: EngineDetail = {
    ...detail,
    comparedWith: exact,
    kept: choice === "rust" ? "rust" : "lossless",
    winner: choice === "rust" ? palette : exact,
    loser: choice === "rust" ? exact : palette,
  };
  postLog(
    `Rust engine: ${blob.size} B (${detail.lossless ? "exact" : `${detail.colours} colours, ${detail.psnr.toFixed(1)} dB`}); ` +
      `${lossless.engineUsed}: ${lossless.blob.size} B; kept ${choice === "rust" ? "Rust engine" : lossless.engineUsed}`,
  );
  return choice === "rust"
    ? { blob, engineUsed: rustEngineUsed(detail), engineDetail }
    : { blob: lossless.blob, engineUsed: lossless.engineUsed, engineDetail };
}

async function readHead(file: Blob): Promise<Uint8Array> {
  return new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer());
}

async function compress({ file, quality, type, id, engine, autoPilot }: CompressionMessage) {
  const postLog = (message: string) => {
    self.postMessage({ type: "log", id, message });
  };

  if (file.size === 0) throw new Error("This file is empty (0 bytes), so there is no image to compress.");

  const outputType = normaliseType(type);
  if (!outputType) throw new Error("Unsupported output type.");

  // Trust the file's bytes over its declared MIME type or extension.
  const head = await readHead(file);
  const sniffed = sniffImageType(head);
  if (sniffed.kind === "unsupported") {
    throw new Error(`${sniffed.label} images are not supported. Use a JPEG, PNG, WebP or AVIF image.`);
  }
  if (sniffed.kind === "unknown") {
    throw new Error("This file is not a JPEG, PNG, WebP or AVIF image, or it is corrupted.");
  }
  const inputType = sniffed.type;

  const dimensions = readImageDimensions(head, inputType);
  if (dimensions) assertDimensions(dimensions.width, dimensions.height);

  postLog("Initialising local compression");
  const normalizedQuality = normaliseQuality(quality);

  const selectedEngine: CompressionEngine = autoPilot
    ? selectAutoPilotEngine(outputType, normalizedQuality)
    : engine || "browser";
  let engineUsed: string = selectedEngine;
  postLog(`Engine selected: ${selectedEngine.toUpperCase()}`);

  // A canvas only holds one frame; keep animations intact instead of flattening them.
  if (isAnimatedImage(head, inputType)) {
    postLog("Animated image detected; keeping the original");
    return { blob: file as Blob, engineUsed: "original-retained" };
  }

  let blob: Blob;
  let engineDetail: EngineDetail | undefined;
  /** AVIF was asked for and the image is over its limit, so another format was written. */
  let avifOverLimit = false;

  const pixels = (flattenAlpha = false) => getImageData(file, flattenAlpha);
  const webpFallback = async () => {
    engineUsed = "browser-webp-fallback";
    return browserEncode(file, "image/webp", normalizedQuality);
  };

  if (selectedEngine === "rust" && autoPilot) {
    ({ blob, engineUsed, engineDetail } = await compressPngAutoPilot(file, normalizedQuality, postLog));
  } else if (selectedEngine === "rust") {
    try {
      const result = await rustEncodePng(await pixels(), normalizedQuality);
      blob = result.blob;
      engineDetail = result.detail;
      engineUsed = rustEngineUsed(result.detail);
    } catch (error) {
      console.warn("[ZeroByteMode] Palette engine failed; using lossless PNG", error);
      const fallback = await losslessPng(file, await pixels(), normalizedQuality);
      blob = fallback.blob;
      engineUsed = fallback.engineUsed === "oxipng" ? "oxipng-fallback" : fallback.engineUsed;
    }
  } else if (selectedEngine === "mozjpeg") {
    try {
      blob = await rustEncodeJpeg(await pixels(true), normalizedQuality);
    } catch (error) {
      console.warn("[ZeroByteMode] JPEG encoder failed; using browser JPEG encoder", error);
      engineUsed = "browser-jpeg-fallback";
      blob = await browserEncode(file, "image/jpeg", normalizedQuality);
    }
  } else if (selectedEngine === "oxipng") {
    ({ blob, engineUsed } = await losslessPng(file, await pixels(), normalizedQuality));
  } else if (selectedEngine === "avif") {
    try {
      blob = await rustEncodeAvif(await pixels(), normalizedQuality);
    } catch (error) {
      console.warn("[ZeroByteMode] AVIF encoder failed; falling back to WebP", error);
      avifOverLimit = error instanceof AvifLimitError;
      try {
        blob = (await rustEncodeWebp(await pixels(), normalizedQuality)).blob;
        engineUsed = "webp-fallback";
      } catch {
        blob = await webpFallback();
      }
    }
  } else if (selectedEngine === "webp") {
    try {
      ({ blob, engineUsed } = await rustEncodeWebp(await pixels(), normalizedQuality));
    } catch (error) {
      console.warn("[ZeroByteMode] WebP encoder failed; using browser WebP encoder", error);
      blob = await webpFallback();
    }
  } else {
    engineUsed = "browser";
    try {
      blob = await browserEncode(file, outputType, normalizedQuality);
    } catch (error) {
      // Browsers cannot all encode WebP/AVIF natively; use the Rust encoder for that format.
      const codec = outputType === "image/avif" ? "avif" : outputType === "image/webp" ? "webp" : null;
      if (!codec || !/cannot encode/.test(String((error as Error)?.message))) throw error;
      engineUsed = `${codec}-fallback`;
      blob =
        codec === "avif"
          ? await rustEncodeAvif(await pixels(), normalizedQuality)
          : (await rustEncodeWebp(await pixels(), normalizedQuality)).blob;
    }
  }

  if (shouldRetainOriginal(blob.size, file.size, outputType, inputType)) {
    engineUsed = "original-retained";
    blob = file;
  }

  console.log(
    `[ZeroByteMode] Complete: ${file.size} → ${blob.size} bytes | Format: ${blob.type} | Encoder: ${engineUsed}`,
  );
  return { blob, engineUsed, engineDetail, avifOverLimit };
}

// Serialise jobs: decoded pixel buffers are large, so never hold two at once.
let queue: Promise<void> = Promise.resolve();

self.onmessage = (event: MessageEvent<CompressionMessage>) => {
  const message = event.data;
  queue = queue.then(async () => {
    try {
      const { blob, ...result } = await compress(message);
      self.postMessage({ success: true, blob, size: blob.size, id: message.id, ...result });
    } catch (error) {
      self.postMessage({
        success: false,
        error: error instanceof Error ? error.message : "Unknown compression error",
        id: message.id,
      });
    }
  });
};
