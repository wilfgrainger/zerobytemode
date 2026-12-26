/**
 * The encoders that actually ship, one per row, for the page to print and tag results with.
 * Every encoder is Rust compiled to WebAssembly; the browser's own encoders are only a
 * fallback. `npm run repo:check` verifies the versions against engine/Cargo.lock.
 */

export interface Codec {
  /** Engine picker id (CompressionEngine) this row describes. */
  id: "rust" | "oxipng" | "mozjpeg" | "webp" | "avif";
  format: "image/png" | "image/jpeg" | "image/webp" | "image/avif";
  /** Short name, e.g. for a spec plate. */
  name: string;
  job: string;
  /** Cargo package that does the encoding, with its exact version and licence. */
  crate: string;
  version: string;
  licence: string;
  language: "Rust";
  /** Values of the worker's `engineUsed` that mean this encoder produced the file. */
  engineIds: readonly string[];
}

export const CODECS: readonly Codec[] = [
  {
    id: "rust",
    format: "image/png",
    name: "ZeroByte engine",
    job: "Palette PNG",
    crate: "zbm-engine",
    version: "0.2.0",
    licence: "MIT",
    language: "Rust",
    engineIds: ["rust", "rust-lossless"],
  },
  {
    id: "oxipng",
    format: "image/png",
    name: "ZeroByte lossless PNG",
    job: "Lossless PNG",
    crate: "zbm-engine",
    version: "0.2.0",
    licence: "MIT",
    language: "Rust",
    engineIds: ["oxipng", "oxipng-fallback"],
  },
  {
    id: "mozjpeg",
    format: "image/jpeg",
    name: "mozjpeg-rs",
    job: "JPEG",
    crate: "mozjpeg-rs",
    version: "0.10.0",
    licence: "BSD-3-Clause",
    language: "Rust",
    engineIds: ["mozjpeg"],
  },
  {
    id: "webp",
    format: "image/webp",
    name: "libwebp-rs",
    job: "WebP, lossy and lossless",
    crate: "libwebp-rs",
    version: "0.1.1",
    licence: "BSD-3-Clause",
    language: "Rust",
    engineIds: ["webp", "webp-lossless", "webp-fallback"],
  },
  {
    id: "avif",
    format: "image/avif",
    name: "ravif + rav1e",
    job: "AVIF",
    crate: "ravif",
    version: "0.13.0",
    licence: "BSD-3-Clause",
    language: "Rust",
    engineIds: ["avif", "avif-fallback"],
  },
];

/**
 * Which implementation produced a result: the Rust engine, the browser's own encoder, or
 * neither (the original file was kept, or nothing was encoded).
 */
export function engineLineage(engineUsed?: string): "Rust" | "Browser" | null {
  if (!engineUsed || engineUsed === "original-retained") return null;
  if (CODECS.some((codec) => codec.engineIds.includes(engineUsed))) return "Rust";
  return "Browser";
}
