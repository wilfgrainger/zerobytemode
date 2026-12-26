import { engineLabel } from "../../lib/compression";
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
  const rustSize = item.rustSize ?? (detail?.kept === "rust" ? outputSize : undefined);
  const pair =
    detail?.comparedWith && rustSize !== undefined
      ? `Rust ${detail.lossless ? "exact" : "palette"} ${formatBytes(rustSize)} vs ${nameOf(detail.comparedWith.engine)} ${formatBytes(detail.comparedWith.size)}`
      : null;

  if (engineUsed === "original-retained") {
    return pair
      ? `${pair}. Neither beat your original, so it is kept.`
      : "Re-encoding would not have helped, so these are your original bytes.";
  }

  if (detail?.comparedWith && pair) {
    const other = nameOf(detail.comparedWith.engine);
    if (detail.kept === "rust") {
      return `${pair}, kept Rust${detail.lossless ? "" : ` (${detail.psnr.toFixed(1)} dB)`}.`;
    }
    const quality = request?.quality ?? 0;
    if (rustSize !== undefined && rustSize >= detail.comparedWith.size) return `${pair}, kept ${other}: it is smaller.`;
    if (quality >= RUST_LOSSLESS_QUALITY) return `${pair}, kept ${other}: quality ${Math.round(quality * 100)} is lossless.`;
    if (detail.psnr < minimumPalettePsnr(quality)) {
      return `${pair}, kept ${other}: Rust only reached ${detail.psnr.toFixed(1)} dB.`;
    }
    return `${pair}, kept ${other}: Rust was not 15% smaller.`;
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
