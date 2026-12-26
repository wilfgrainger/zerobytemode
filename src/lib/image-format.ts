/** Pure byte-level helpers shared by the compression worker and tests. */

export type SniffedType = "image/jpeg" | "image/png" | "image/webp" | "image/avif";

/** Largest decoded image (width x height) the local codecs are asked to hold in memory. */
export const MAX_PIXELS = 100_000_000;

/** Largest image the AVIF encoder takes. Mirrors `MAX_AVIF_PIXELS` in engine/src/avif.rs. */
export const MAX_AVIF_PIXELS = 40_000_000;

/** Bytes of the file the worker reads up front for sniffing and header parsing. */
export const SNIFF_BYTES = 1024 * 1024;

export type SniffResult =
  | { kind: "supported"; type: SniffedType }
  | { kind: "unsupported"; label: string }
  | { kind: "unknown" };

function ascii(bytes: Uint8Array, start: number, end: number): string {
  let out = "";
  for (let i = start; i < end && i < bytes.length; i += 1) out += String.fromCharCode(bytes[i]);
  return out;
}

function u32be(bytes: Uint8Array, at: number): number {
  return ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
}

function u24le(bytes: Uint8Array, at: number): number {
  return bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16);
}

function ftypBrands(bytes: Uint8Array): string[] {
  const size = Math.min(u32be(bytes, 0), bytes.length);
  const brands = [ascii(bytes, 8, 12)];
  for (let at = 16; at + 4 <= size; at += 4) brands.push(ascii(bytes, at, at + 4));
  return brands;
}

/** Identify an image by its magic bytes instead of trusting file.type or the extension. */
export function sniffImageType(bytes: Uint8Array): SniffResult {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { kind: "supported", type: "image/jpeg" };
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    ascii(bytes, 1, 4) === "PNG" &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a
  ) {
    return { kind: "supported", type: "image/png" };
  }
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") {
    return { kind: "supported", type: "image/webp" };
  }
  if (bytes.length >= 12 && ascii(bytes, 4, 8) === "ftyp") {
    const brands = ftypBrands(bytes);
    if (brands.some((brand) => brand === "avif" || brand === "avis")) {
      return { kind: "supported", type: "image/avif" };
    }
    if (brands.some((brand) => /^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(brand))) {
      return { kind: "unsupported", label: "HEIC/HEIF" };
    }
  }
  if (ascii(bytes, 0, 4) === "GIF8") return { kind: "unsupported", label: "GIF" };
  if (bytes.length >= 2 && ascii(bytes, 0, 2) === "BM") return { kind: "unsupported", label: "BMP" };
  return { kind: "unknown" };
}

/**
 * True when the file holds more than one frame (APNG, animated WebP, AVIF sequence).
 * Re-encoding such a file through a canvas silently keeps only the first frame.
 */
export function isAnimatedImage(bytes: Uint8Array, type: SniffedType): boolean {
  if (type === "image/png") {
    let at = 8;
    while (at + 8 <= bytes.length) {
      const length = u32be(bytes, at);
      const name = ascii(bytes, at + 4, at + 8);
      if (name === "acTL") return true;
      if (name === "IDAT" || name === "IEND") return false;
      at += 12 + length;
    }
    return false;
  }
  if (type === "image/webp") {
    let at = 12;
    while (at + 8 <= bytes.length) {
      const name = ascii(bytes, at, at + 4);
      // RIFF chunk sizes are little-endian.
      const size =
        (bytes[at + 4] | (bytes[at + 5] << 8) | (bytes[at + 6] << 16) | (bytes[at + 7] << 24)) >>> 0;
      if (name === "VP8X") return (bytes[at + 8] & 0x02) !== 0;
      if (name === "ANIM" || name === "ANMF") return true;
      if (name === "VP8 " || name === "VP8L") return false;
      at += 8 + size + (size & 1);
    }
    return false;
  }
  if (type === "image/avif") {
    return ftypBrands(bytes).includes("avis");
  }
  return false;
}

export interface Dimensions {
  width: number;
  height: number;
}

/** Read pixel dimensions from the header without decoding. Returns null when not found. */
export function readImageDimensions(bytes: Uint8Array, type: SniffedType): Dimensions | null {
  if (type === "image/png") {
    if (bytes.length >= 24 && ascii(bytes, 12, 16) === "IHDR") {
      return { width: u32be(bytes, 16), height: u32be(bytes, 20) };
    }
    return null;
  }

  if (type === "image/jpeg") {
    let at = 2;
    while (at + 4 <= bytes.length) {
      if (bytes[at] !== 0xff) {
        at += 1;
        continue;
      }
      const marker = bytes[at + 1];
      if (marker === 0xff) {
        at += 1;
        continue;
      }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        at += 2;
        continue;
      }
      const length = (bytes[at + 2] << 8) | bytes[at + 3];
      const isSof =
        marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isSof) {
        if (at + 9 > bytes.length) return null;
        return {
          height: (bytes[at + 5] << 8) | bytes[at + 6],
          width: (bytes[at + 7] << 8) | bytes[at + 8],
        };
      }
      if (marker === 0xda) return null;
      at += 2 + length;
    }
    return null;
  }

  if (type === "image/webp") {
    const name = ascii(bytes, 12, 16);
    if (name === "VP8X" && bytes.length >= 30) {
      return { width: u24le(bytes, 24) + 1, height: u24le(bytes, 27) + 1 };
    }
    if (name === "VP8L" && bytes.length >= 25 && bytes[20] === 0x2f) {
      const bits = (bytes[21] | (bytes[22] << 8) | (bytes[23] << 16) | (bytes[24] << 24)) >>> 0;
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    if (name === "VP8 " && bytes.length >= 30 && bytes[23] === 0x9d && bytes[24] === 0x01) {
      return {
        width: (bytes[26] | (bytes[27] << 8)) & 0x3fff,
        height: (bytes[28] | (bytes[29] << 8)) & 0x3fff,
      };
    }
    return null;
  }

  // AVIF: find the first 'ispe' (image spatial extents) property box.
  for (let at = 0; at + 16 <= bytes.length; at += 1) {
    if (bytes[at] === 0x69 && ascii(bytes, at, at + 4) === "ispe") {
      return { width: u32be(bytes, at + 8), height: u32be(bytes, at + 12) };
    }
  }
  return null;
}

/** Map any quality value (0-1 fraction or 1-100 percent) to a safe 0.01-1 fraction. */
export function normaliseQuality(quality: number): number {
  if (!Number.isFinite(quality)) return 0.82;
  const fraction = quality > 1 ? quality / 100 : quality;
  return Math.max(0.01, Math.min(1, fraction));
}

/**
 * Keep the original when re-encoding to the same format did not make it smaller.
 * Compares the format that was requested, not the one a fallback happened to produce.
 */
export function shouldRetainOriginal(
  outputSize: number,
  inputSize: number,
  requestedType: string,
  inputType: string,
): boolean {
  return requestedType === inputType && outputSize >= inputSize;
}
