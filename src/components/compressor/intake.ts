import { normaliseImageFile } from "../../lib/compression";
import { sniffImageType } from "../../lib/image-format";

/** Enough of a file to identify it, including an AVIF's list of compatible brands. */
const HEAD_BYTES = 4096;

type Rejection = "type" | "empty" | "contents" | "format";

export type Inspection =
  | { ok: true; file: File }
  | { ok: false; name: string; reason: Rejection; label?: string };

/** Check a picked file by name, size and magic bytes before it is allowed into the queue. */
export async function inspectFile(file: File): Promise<Inspection> {
  const name = file.name || "unnamed file";
  const normalised = normaliseImageFile(file);
  if (!normalised) return { ok: false, name, reason: "type" };
  if (file.size === 0) return { ok: false, name, reason: "empty" };

  try {
    const sniffed = sniffImageType(new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer()));
    if (sniffed.kind === "unsupported") return { ok: false, name, reason: "format", label: sniffed.label };
    if (sniffed.kind === "unknown") return { ok: false, name, reason: "contents" };
  } catch {
    return { ok: false, name, reason: "contents" };
  }
  return { ok: true, file: normalised };
}

const listNames = (names: string[]) => {
  const remainder = names.length > 2 ? ` and ${names.length - 2} more` : "";
  return `${names.slice(0, 2).join(", ")}${remainder}`;
};

/** One specific sentence per kind of problem, each naming the files. */
export function describeRejections(results: Inspection[]): string | null {
  const rejected = results.filter((result): result is Extract<Inspection, { ok: false }> => !result.ok);
  if (!rejected.length) return null;

  const namesFor = (reason: Rejection) => rejected.filter((result) => result.reason === reason).map((result) => result.name);
  const use = "Use JPEG, PNG, WebP or AVIF.";
  const sentences: string[] = [];

  const wrongType = namesFor("type");
  if (wrongType.length) {
    sentences.push(`Skipped unsupported file${wrongType.length === 1 ? "" : "s"}: ${listNames(wrongType)}. ${use}`);
  }
  const empty = namesFor("empty");
  if (empty.length) {
    sentences.push(`Skipped empty file${empty.length === 1 ? "" : "s"} (0 bytes): ${listNames(empty)}.`);
  }
  const contents = namesFor("contents");
  if (contents.length) {
    sentences.push(`Skipped ${listNames(contents)}: the contents are not a JPEG, PNG, WebP or AVIF image.`);
  }
  for (const result of rejected.filter((entry) => entry.reason === "format")) {
    sentences.push(`Skipped ${result.name}: it is a ${result.label} image. ${use}`);
  }
  return sentences.join(" ");
}
