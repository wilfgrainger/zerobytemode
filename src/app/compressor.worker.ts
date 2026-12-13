/**
 * ZeroByteMode local compression worker: open @jsquash WASM codecs plus ZeroByteMode's own
 * Rust engine (engine/, built to src/engine-wasm/ by `npm run build:engine`).
 */

import {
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

/** Facts about a Rust engine result, reported alongside the blob. */
interface EngineDetail {
  colours: number;
  psnr: number;
  lossless: boolean;
  /** Auto-pilot only: the lossless PNG it was compared with. */
  comparedWith?: { engine: string; size: number };
  /** Auto-pilot only: which result was kept. */
  kept?: "rust" | "lossless";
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

function selectAutoPilotEngine(
  inputType: SupportedImageType,
  outputType: SupportedImageType,
  quality: number,
): CompressionEngine {
  // PNG output: try the Rust palette encoder against lossless OxiPNG (see compressPngAutoPilot).
  if (outputType === "image/png") return quality >= RUST_LOSSLESS_QUALITY ? "oxipng" : "rust";

  if (outputType !== inputType) {
    if (outputType === "image/jpeg") return "mozjpeg";
    if (outputType === "image/webp") return "webp";
    return "avif";
  }

  if (inputType === "image/jpeg") return "mozjpeg";
  if (inputType === "image/avif") return "avif";
  return "browser";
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

async function encodeImageData(
  codec: "mozjpeg" | "oxipng" | "webp" | "avif",
  imageData: ImageData,
  quality: number,
): Promise<Blob> {
  const percent = Math.round(quality * 100);
  if (codec === "mozjpeg") {
    const { encode } = await import("@jsquash/jpeg");
    return new Blob([await encode(imageData, { quality: percent })], { type: "image/jpeg" });
  }
  if (codec === "oxipng") {
    const { optimise } = await import("@jsquash/oxipng");
    return new Blob([await optimise(imageData, { level: 3, interlace: false })], {
      type: "image/png",
    });
  }
  if (codec === "webp") {
    const { encode } = await import("@jsquash/webp");
    return new Blob([await encode(imageData, { quality: percent })], { type: "image/webp" });
  }
  const { default: encode } = await import("@jsquash/avif/encode");
  return new Blob([await encode(imageData, { quality: percent, speed: 6 })], {
    type: "image/avif",
  });
}

async function wasmEncode(
  codec: "mozjpeg" | "oxipng" | "webp" | "avif",
  file: Blob,
  quality: number,
): Promise<Blob> {
  return encodeImageData(codec, await getImageData(file, codec === "mozjpeg"), quality);
}

type RustEngineModule = typeof import("../engine-wasm/zbm_engine.js");
let rustEngine: Promise<RustEngineModule> | null = null;

/** Load the Rust engine once. Its .wasm is a same-origin asset emitted by the build. */
function loadRustEngine(): Promise<RustEngineModule> {
  rustEngine ??= import("../engine-wasm/zbm_engine.js").then(async (engine) => {
    await engine.default();
    return engine;
  });
  rustEngine.catch(() => {
    rustEngine = null;
  });
  return rustEngine;
}

async function rustEncodePng(
  imageData: ImageData,
  quality: number,
): Promise<{ blob: Blob; detail: EngineDetail }> {
  const engine = await loadRustEngine();
  const pixels = new Uint8Array(imageData.data.buffer, imageData.data.byteOffset, imageData.data.byteLength);
  const output = engine.compressPng(pixels, imageData.width, imageData.height, Math.round(quality * 100), true);
  try {
    const bytes = output.takeBytes();
    return {
      blob: new Blob([bytes as BlobPart], { type: "image/png" }),
      detail: { colours: output.colours, psnr: output.psnr, lossless: output.lossless },
    };
  } finally {
    output.free();
  }
}

const rustEngineUsed = (detail: EngineDetail) => (detail.lossless ? "rust-lossless" : "rust");

/** Lossless PNG baseline: OxiPNG, or the browser's PNG encoder if OxiPNG fails. */
async function losslessPng(file: Blob, imageData: ImageData, quality: number) {
  try {
    return { blob: await encodeImageData("oxipng", imageData, quality), engineUsed: "oxipng" };
  } catch (error) {
    console.warn("[ZeroByteMode] OxiPNG failed; using browser PNG encoder", error);
    return { blob: await browserEncode(file, "image/png", quality), engineUsed: "browser-png-fallback" };
  }
}

/**
 * Auto-pilot PNG: encode with the Rust palette engine and with lossless OxiPNG from the same
 * decoded pixels, then keep the Rust PNG only when chooseAutoPilotPng says it has earned it.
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
  const engineDetail: EngineDetail = {
    ...detail,
    comparedWith: { engine: lossless.engineUsed, size: lossless.blob.size },
    kept: choice === "rust" ? "rust" : "lossless",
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
    ? selectAutoPilotEngine(inputType, outputType, normalizedQuality)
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

  if (selectedEngine === "rust" && autoPilot) {
    ({ blob, engineUsed, engineDetail } = await compressPngAutoPilot(file, normalizedQuality, postLog));
  } else if (selectedEngine === "rust") {
    try {
      const result = await rustEncodePng(await getImageData(file, false), normalizedQuality);
      blob = result.blob;
      engineDetail = result.detail;
      engineUsed = rustEngineUsed(result.detail);
    } catch (error) {
      console.warn("[ZeroByteMode] Rust engine failed; using OxiPNG", error);
      try {
        blob = await wasmEncode("oxipng", file, normalizedQuality);
        engineUsed = "oxipng-fallback";
      } catch {
        engineUsed = "browser-png-fallback";
        blob = await browserEncode(file, "image/png", normalizedQuality);
      }
    }
  } else if (selectedEngine === "mozjpeg") {
    try {
      blob = await wasmEncode("mozjpeg", file, normalizedQuality);
    } catch (error) {
      console.warn("[ZeroByteMode] MozJPEG failed; using browser JPEG encoder", error);
      engineUsed = "browser-jpeg-fallback";
      blob = await browserEncode(file, "image/jpeg", normalizedQuality);
    }
  } else if (selectedEngine === "oxipng") {
    try {
      blob = await wasmEncode("oxipng", file, normalizedQuality);
    } catch (error) {
      console.warn("[ZeroByteMode] OxiPNG failed; using browser PNG encoder", error);
      engineUsed = "browser-png-fallback";
      blob = await browserEncode(file, "image/png", normalizedQuality);
    }
  } else if (selectedEngine === "avif") {
    try {
      blob = await wasmEncode("avif", file, normalizedQuality);
    } catch (error) {
      console.warn("[ZeroByteMode] AVIF failed; falling back to WebP", error);
      try {
        blob = await wasmEncode("webp", file, normalizedQuality);
        engineUsed = "webp-fallback";
      } catch {
        engineUsed = "browser-webp-fallback";
        blob = await browserEncode(file, "image/webp", normalizedQuality);
      }
    }
  } else if (selectedEngine === "webp") {
    try {
      blob = await wasmEncode("webp", file, normalizedQuality);
    } catch (error) {
      console.warn("[ZeroByteMode] WebP failed; using browser WebP encoder", error);
      engineUsed = "browser-webp-fallback";
      blob = await browserEncode(file, "image/webp", normalizedQuality);
    }
  } else {
    engineUsed = "browser";
    try {
      blob = await browserEncode(file, outputType, normalizedQuality);
    } catch (error) {
      // Browsers cannot all encode WebP/AVIF natively; use the bundled codec for that format.
      const codec = outputType === "image/avif" ? "avif" : outputType === "image/webp" ? "webp" : null;
      if (!codec || !/cannot encode/.test(String((error as Error)?.message))) throw error;
      engineUsed = `${codec}-fallback`;
      blob = await wasmEncode(codec, file, normalizedQuality);
    }
  }

  if (shouldRetainOriginal(blob.size, file.size, outputType, inputType)) {
    engineUsed = "original-retained";
    blob = file;
  }

  console.log(
    `[ZeroByteMode] Complete: ${file.size} → ${blob.size} bytes | Format: ${blob.type} | Encoder: ${engineUsed}`,
  );
  return { blob, engineUsed, engineDetail };
}

// Serialise jobs: decoded pixel buffers are large, so never hold two at once.
let queue: Promise<void> = Promise.resolve();

self.onmessage = (event: MessageEvent<CompressionMessage>) => {
  const message = event.data;
  queue = queue.then(async () => {
    try {
      const { blob, engineUsed, engineDetail } = await compress(message);
      self.postMessage({ success: true, blob, size: blob.size, id: message.id, engineUsed, engineDetail });
    } catch (error) {
      self.postMessage({
        success: false,
        error: error instanceof Error ? error.message : "Unknown compression error",
        id: message.id,
      });
    }
  });
};
