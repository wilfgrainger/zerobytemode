/** ZeroByteMode local compression worker using open @jsquash WASM codecs. */

import {
  MAX_PIXELS,
  SNIFF_BYTES,
  isAnimatedImage,
  normaliseQuality,
  readImageDimensions,
  shouldRetainOriginal,
  sniffImageType,
} from "../lib/image-format";

type SupportedImageType = "image/jpeg" | "image/png" | "image/webp" | "image/avif";
type CompressionEngine = "browser" | "mozjpeg" | "oxipng" | "webp" | "avif";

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
): CompressionEngine {
  if (outputType !== inputType) {
    if (outputType === "image/jpeg") return "mozjpeg";
    if (outputType === "image/png") return "oxipng";
    if (outputType === "image/webp") return "webp";
    return "avif";
  }

  if (inputType === "image/png") return "oxipng";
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

async function wasmEncode(
  codec: "mozjpeg" | "oxipng" | "webp" | "avif",
  file: Blob,
  quality: number,
): Promise<Blob> {
  const percent = Math.round(quality * 100);
  const imageData = await getImageData(file, codec === "mozjpeg");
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
    ? selectAutoPilotEngine(inputType, outputType)
    : engine || "browser";
  let engineUsed: string = selectedEngine;
  postLog(`Engine selected: ${selectedEngine.toUpperCase()}`);

  // A canvas only holds one frame; keep animations intact instead of flattening them.
  if (isAnimatedImage(head, inputType)) {
    postLog("Animated image detected; keeping the original");
    return { blob: file as Blob, engineUsed: "original-retained" };
  }

  let blob: Blob;

  if (selectedEngine === "mozjpeg") {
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
  return { blob, engineUsed };
}

// Serialise jobs: decoded pixel buffers are large, so never hold two at once.
let queue: Promise<void> = Promise.resolve();

self.onmessage = (event: MessageEvent<CompressionMessage>) => {
  const message = event.data;
  queue = queue.then(async () => {
    try {
      const { blob, engineUsed } = await compress(message);
      self.postMessage({ success: true, blob, size: blob.size, id: message.id, engineUsed });
    } catch (error) {
      self.postMessage({
        success: false,
        error: error instanceof Error ? error.message : "Unknown compression error",
        id: message.id,
      });
    }
  });
};
