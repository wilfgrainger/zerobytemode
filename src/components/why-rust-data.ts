import { RUST_ENGINE_FACTS } from "../lib/rust-engine";

export type CodecLanguage = "Rust" | "C" | "Browser";

export interface CodecRow {
  codec: string;
  language: CodecLanguage;
  job: string;
  /** Values of `engineUsed` the worker reports when this codec produced a file. */
  engineIds: readonly string[];
}

export interface BenchmarkRow {
  corpus: string;
  codec: string;
  bytes: number;
  /** Output bytes divided by input bytes. */
  ratio: number;
  psnr: number;
  ssim?: number;
  milliseconds: number;
}

const CODECS: readonly CodecRow[] = [
  { codec: "ZeroByte engine", language: "Rust", job: "Palette PNG", engineIds: ["rust", "rust-lossless"] },
  { codec: "OxiPNG", language: "Rust", job: "Lossless PNG", engineIds: ["oxipng", "oxipng-fallback"] },
  { codec: "MozJPEG", language: "C", job: "JPEG", engineIds: ["mozjpeg"] },
  { codec: "libwebp", language: "C", job: "WebP", engineIds: ["webp", "webp-fallback"] },
  { codec: "libavif", language: "C", job: "AVIF", engineIds: ["avif", "avif-fallback"] },
  {
    codec: "Browser native",
    language: "Browser",
    job: "Fallback",
    engineIds: ["browser", "browser-jpeg-fallback", "browser-png-fallback", "browser-webp-fallback", "browser-avif-fallback"],
  },
];

/** Everything the "Why Rust" region and the engine tags say comes from here. */
export const WHY_RUST = {
  facts: RUST_ENGINE_FACTS.slice(0, 3),
  codecs: CODECS,
  // TODO(benchmark): feed these rows from the measured results in src/lib/benchmark.ts once they
  // are checked in. Until then the list stays empty and the page shows no figures.
  benchmark: [] as readonly BenchmarkRow[],
};

/** The language an encoder is written in, or null when the page does not know it. */
export function engineLanguage(engineUsed?: string): CodecLanguage | null {
  if (!engineUsed) return null;
  const row = WHY_RUST.codecs.find((codec) => codec.engineIds.includes(engineUsed));
  if (row) return row.language;
  return engineUsed.startsWith("rust") ? "Rust" : null;
}
