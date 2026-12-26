import { engineLabel } from "../../lib/compression";
import { MAX_AVIF_PIXELS } from "../../lib/image-format";
import { RUST_LOSSLESS_QUALITY, minimumPalettePsnr } from "../../lib/rust-engine";
import { ImageItem } from "./types";

export const formatBytes = (bytes: number) => {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** index;
  const digits = index === 0 ? 0 : index === 1 ? (value < 10 ? 1 : 0) : 2;
  return `${value.toFixed(digits)} ${units[index]}`;
};

export interface SizeChange {
  kind: "smaller" | "larger" | "same" | "kept";
  /** Short figure for the film edge. */
  figure: string;
  /** The same in words, for assistive technology. */
  words: string;
}

export function sizeChange(input: number, output: number, engineUsed?: string): SizeChange {
  if (engineUsed === "original-retained") return { kind: "kept", figure: "original kept", words: "original kept" };
  const percent = input > 0 ? Math.round(Math.abs(1 - output / input) * 100) : 0;
  if (output === input || percent === 0) return { kind: "same", figure: "same size", words: "same size" };
  return output < input
    ? { kind: "smaller", figure: `\u2212${percent}%`, words: `${percent}% smaller` }
    : { kind: "larger", figure: `grew ${percent}%`, words: `grew ${percent}%` };
}

const nameOf = (engine: string) => engineLabel(engine) ?? engine;

const FORMAT_NAMES: Record<string, string> = {
  "image/jpeg": "JPEG",
  "image/png": "PNG",
  "image/webp": "WebP",
  "image/avif": "AVIF",
};

/** One line on why this encoder's output is the one the frame holds. */
export function explainResult(item: ImageItem): string | null {
  const { engineUsed, engineDetail: detail, outputSize, request } = item;
  if (item.status !== "done" || !engineUsed || typeof outputSize !== "number") return null;
  // Auto-pilot PNG: the worker reports both candidates, the palette one and the lossless one.
  const sides = detail?.winner && detail.loser ? [detail.winner, detail.loser] : [];
  const palette = sides.find((side) => side.engine.startsWith("rust"));
  const exact = sides.find((side) => side !== palette);
  const pair =
    detail && palette && exact
      ? `Rust ${detail.lossless ? "exact" : "palette"} ${formatBytes(palette.size)} vs ${nameOf(exact.engine)} ${formatBytes(exact.size)}`
      : null;

  if (item.avifOverLimit) {
    const limit = `AVIF is limited to ${MAX_AVIF_PIXELS / 1_000_000} MP in this build`;
    return engineUsed === "original-retained"
      ? `${limit}, and WebP was no smaller, so these are your original bytes.`
      : `${limit}, so WebP was written instead.`;
  }

  if (engineUsed === "original-retained") {
    return pair
      ? `${pair}. Neither beat your original, so it is kept.`
      : "Re-encoding would not have helped, so these are your original bytes.";
  }

  if (detail && pair && palette && exact) {
    if (detail.winner === palette) {
      return `${pair}, kept the palette${detail.lossless ? "" : ` (${detail.psnr.toFixed(1)} dB)`}.`;
    }
    const quality = request?.quality ?? 0;
    if (palette.size >= exact.size) return `${pair}, kept lossless: it is smaller.`;
    if (quality >= RUST_LOSSLESS_QUALITY) return `${pair}, kept lossless: quality ${Math.round(quality * 100)} asks for it.`;
    if (detail.psnr < minimumPalettePsnr(quality)) {
      return `${pair}, kept lossless: the palette only reached ${detail.psnr.toFixed(1)} dB.`;
    }
    return `${pair}, kept lossless: the palette was not 15% smaller.`;
  }

  if (detail) {
    return detail.lossless
      ? `Exact pixels in ${detail.colours} colours.`
      : `${detail.colours} colours, ${detail.psnr.toFixed(1)} dB against your original.`;
  }

  if (engineUsed.endsWith("-fallback")) return "The first-choice encoder could not run, so a fallback did.";
  const format = FORMAT_NAMES[item.outputType ?? ""] ?? "this format";
  return request?.autoPilot ? `Auto-pilot's choice for ${format}.` : `The engine you chose, writing ${format}.`;
}
