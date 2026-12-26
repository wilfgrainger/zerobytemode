/**
 * ZeroByteMode's first-party Rust PNG engine (source: engine/src/png, built to WebAssembly by
 * `npm run build:engine`). Shared by the compression worker, the page and the tests, so the
 * Auto-pilot rule and every user-facing claim come from one place. The other formats' Rust
 * encoders are listed in codecs.ts.
 */

export const RUST_ENGINE_ID = "rust" as const;

/** Name for engine pickers and result rows. */
export const RUST_ENGINE_LABEL = "ZeroByte Rust engine";

/** One-line description. Each statement is backed by engine/ and tests/rust-engine.spec.ts. */
export const RUST_ENGINE_DESCRIPTION =
  "Our own PNG compressor, written in Rust and compiled to WebAssembly. It reduces images to an optimised palette of up to 256 colours and writes the smallest PNG it can, entirely inside your browser.";

/**
 * Short factual points the page may show. Keep them true: each names behaviour that the
 * Rust tests (engine/tests/png.rs) or browser tests (tests/rust-engine.spec.ts) check.
 */
export const RUST_ENGINE_FACTS = [
  "Written in Rust, compiled to WebAssembly and built from source in this repository.",
  "Runs in your browser's Web Worker: one thread, no upload, no server.",
  "Lossy PNG: a palette of up to 256 colours, refined with k-means, with dithering on opaque images.",
  "Keeps transparency: fully transparent pixels stay transparent and opaque pixels stay opaque.",
  "Images with 256 colours or fewer are stored exactly, without loss.",
  "Auto-pilot keeps a lossy Rust PNG only when it is at least 15% smaller than the lossless PNG and passes a quality check.",
] as const;

/** Quality (0–1) from which the PNG engine encodes losslessly. Mirrors engine LOSSLESS_QUALITY. */
export const RUST_LOSSLESS_QUALITY = 0.95;

/** Auto-pilot keeps the palette PNG only if it is at most this fraction of the lossless size. */
export const RUST_MAX_SIZE_RATIO = 0.85;

/**
 * Minimum PSNR (dB, over RGBA, dithering included) Auto-pilot accepts for a lossy palette PNG
 * at a given quality: 26 dB at quality 0.6, 28.2 dB at 0.82, 29.4 dB at 0.94.
 */
export function minimumPalettePsnr(quality: number): number {
  return 20 + 10 * Math.max(0, Math.min(1, quality));
}

export interface PaletteCandidate {
  /** Size of the Rust engine's PNG. */
  size: number;
  /** PSNR of the Rust PNG against the decoded input (99 when exact). */
  psnr: number;
  /** True when the Rust PNG is pixel-exact. */
  lossless: boolean;
}

/** "oxipng" is the stable id of the lossless PNG result, now written by the Rust engine. */
export type AutoPilotPngChoice = "rust" | "oxipng";

/**
 * Auto-pilot rule for PNG output. An exact palette result simply has to be smaller. A lossy one
 * must be at least 15% smaller than the lossless PNG and meet the PSNR floor for the quality.
 */
export function chooseAutoPilotPng(
  candidate: PaletteCandidate,
  losslessSize: number,
  quality: number,
): AutoPilotPngChoice {
  if (candidate.lossless) return candidate.size < losslessSize ? "rust" : "oxipng";
  if (quality >= RUST_LOSSLESS_QUALITY) return "oxipng";
  if (candidate.psnr < minimumPalettePsnr(quality)) return "oxipng";
  return candidate.size <= losslessSize * RUST_MAX_SIZE_RATIO ? "rust" : "oxipng";
}
