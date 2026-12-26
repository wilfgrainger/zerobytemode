import { RUST_ENGINE_LABEL } from "./rust-engine";

export type OutputFormat =
  | "auto"
  | "image/jpeg"
  | "image/png"
  | "image/webp"
  | "image/avif";

export type CompressionEngine =
  | "autopilot"
  | "browser"
  | "mozjpeg"
  | "oxipng"
  | "webp"
  | "avif"
  | "rust";

export type SupportedImageType = Exclude<OutputFormat, "auto">;

export interface CompressionRequest {
  quality: number;
  type: SupportedImageType;
  engine: Exclude<CompressionEngine, "autopilot">;
  autoPilot: boolean;
}

export const SUPPORTED_IMAGE_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
] as const satisfies readonly SupportedImageType[];

export const FILE_ACCEPT = [
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".avif",
  ...SUPPORTED_IMAGE_TYPES,
].join(",");

const TYPE_BY_EXTENSION: Record<string, SupportedImageType> = {
  avif: "image/avif",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

const GENERIC_FILE_TYPES = new Set(["", "application/octet-stream"]);

const FIXED_ENGINE_TYPE: Partial<Record<CompressionEngine, SupportedImageType>> = {
  avif: "image/avif",
  mozjpeg: "image/jpeg",
  oxipng: "image/png",
  rust: "image/png",
  webp: "image/webp",
};

/**
 * Engine picker entries, in display order. The page may render these directly. The values are
 * stable ids; the labels name the Rust encoder behind each one (see codecs.ts).
 */
export const ENGINE_CHOICES: ReadonlyArray<{ value: CompressionEngine; label: string }> = [
  { value: "autopilot", label: "Auto-pilot" },
  { value: "rust", label: RUST_ENGINE_LABEL },
  { value: "mozjpeg", label: "MozJPEG (Rust port)" },
  { value: "oxipng", label: "Lossless PNG (Rust)" },
  { value: "webp", label: "libwebp (Rust port)" },
  { value: "avif", label: "ravif AVIF (Rust)" },
  { value: "browser", label: "Browser native" },
];

/** The one output format an engine produces, or null when it follows the format picker. */
export function fixedEngineType(engine: CompressionEngine): SupportedImageType | null {
  return FIXED_ENGINE_TYPE[engine] ?? null;
}

const ENGINE_LABELS: Record<string, string> = {
  avif: "ravif (Rust)",
  "avif-fallback": "ravif fallback (Rust)",
  "browser-avif-fallback": "browser AVIF fallback",
  browser: "browser native",
  "browser-jpeg-fallback": "browser JPEG fallback",
  "browser-png-fallback": "browser PNG fallback",
  "browser-webp-fallback": "browser WebP fallback",
  mozjpeg: "MozJPEG (Rust port)",
  "original-retained": "original kept",
  oxipng: "Rust lossless PNG",
  "oxipng-fallback": "Rust lossless PNG fallback",
  rust: RUST_ENGINE_LABEL,
  "rust-lossless": `${RUST_ENGINE_LABEL} (lossless)`,
  webp: "libwebp (Rust port)",
  "webp-fallback": "libwebp fallback (Rust port)",
  "webp-lossless": "libwebp lossless (Rust port)",
};

export function normaliseImageType(type: string, filename = ""): SupportedImageType | null {
  const lowerType = type.toLowerCase();
  const canonicalType = lowerType === "image/jpg" ? "image/jpeg" : lowerType;
  if ((SUPPORTED_IMAGE_TYPES as readonly string[]).includes(canonicalType)) {
    return canonicalType as SupportedImageType;
  }

  if (!GENERIC_FILE_TYPES.has(canonicalType)) return null;

  const extension = filename.split(".").pop()?.toLowerCase() ?? "";
  return TYPE_BY_EXTENSION[extension] ?? null;
}

export function normaliseImageFile(file: File): File | null {
  const type = normaliseImageType(file.type, file.name);
  if (!type) return null;
  if (file.type === type) return file;

  return new File([file], file.name, {
    lastModified: file.lastModified,
    type,
  });
}

export function resolveOutputType(
  inputType: string,
  selectedFormat: OutputFormat,
  selectedEngine: CompressionEngine,
): SupportedImageType {
  const engineType = FIXED_ENGINE_TYPE[selectedEngine];
  if (engineType) return engineType;
  if (selectedFormat !== "auto") return selectedFormat;

  return normaliseImageType(inputType) ?? "image/webp";
}

export function createCompressionRequest(
  inputType: string,
  qualityPercent: number,
  selectedFormat: OutputFormat,
  selectedEngine: CompressionEngine,
): CompressionRequest {
  const type = resolveOutputType(inputType, selectedFormat, selectedEngine);
  return {
    quality: Math.max(1, Math.min(100, qualityPercent)) / 100,
    type,
    engine: selectedEngine === "autopilot" ? "browser" : selectedEngine,
    autoPilot: selectedEngine === "autopilot",
  };
}

export function outputExtension(type: string): string {
  if (type === "image/jpeg" || type === "image/jpg") return "jpg";
  if (type === "image/png") return "png";
  if (type === "image/avif") return "avif";
  if (type === "image/webp") return "webp";
  return "bin";
}

const MAX_FILENAME_LENGTH = 120;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;
const IMAGE_EXTENSION = /\.(jpe?g|png|webp|avif)$/i;

export function safeFilename(filename: string): string {
  let cleaned = filename
    // Path separators, control characters, Windows-reserved punctuation and bidi overrides
    // (which can disguise a file extension).
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g, "-")
    .replace(/\s+/g, " ")
    .replace(/^\.+|[. ]+$/g, "")
    .trim();
  if (cleaned.length > MAX_FILENAME_LENGTH) {
    const dot = cleaned.lastIndexOf(".");
    const extension = dot > 0 && cleaned.length - dot <= 8 ? cleaned.slice(dot) : "";
    cleaned = cleaned.slice(0, MAX_FILENAME_LENGTH - extension.length).trimEnd() + extension;
  }
  if (WINDOWS_RESERVED.test(cleaned)) cleaned = `_${cleaned}`;
  return cleaned || "image";
}

export function safeStem(filename: string): string {
  const cleaned = safeFilename(filename);
  // Only drop a real image extension so "v1.2" or "IMG.final" keep their full names.
  const stem = cleaned.replace(IMAGE_EXTENSION, "").replace(/[. ]+$/g, "");
  return stem || "image";
}

export function outputFilename(
  originalName: string,
  outputType: string,
  engineUsed?: string,
): string {
  const original = safeFilename(originalName);
  if (engineUsed === "original-retained") return original;
  return `${safeStem(original)}.${outputExtension(outputType)}`;
}

export function uniqueFilename(filename: string, used: Set<string>): string {
  const safe = safeFilename(filename);
  const key = safe.toLowerCase();
  if (!used.has(key)) {
    used.add(key);
    return safe;
  }

  const dot = safe.lastIndexOf(".");
  const stem = dot > 0 ? safe.slice(0, dot) : safe;
  const extension = dot > 0 ? safe.slice(dot) : "";
  let index = 2;
  let candidate = `${stem}-${index}${extension}`;

  while (used.has(candidate.toLowerCase())) {
    index += 1;
    candidate = `${stem}-${index}${extension}`;
  }

  used.add(candidate.toLowerCase());
  return candidate;
}

export function formatSizeDelta(originalSize: number, outputSize: number): string {
  if (originalSize <= 0 || outputSize < 0) return "Size unavailable";
  const percent = Math.round(Math.abs(1 - outputSize / originalSize) * 100);
  if (percent === 0) return "Same size";
  return outputSize < originalSize ? `${percent}% smaller` : `${percent}% larger`;
}

export function engineLabel(engineUsed?: string): string | null {
  if (!engineUsed) return null;
  return ENGINE_LABELS[engineUsed] ?? engineUsed.replaceAll("-", " ");
}
