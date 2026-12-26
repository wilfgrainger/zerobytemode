/**
 * Test images, generated at run time so the repository holds no binaries. PNG is written here
 * with zlib alone. JPEG, WebP and AVIF inputs come from the engine built by `npm run build:engine`,
 * run in Node: WebKit cannot encode WebP from a canvas and no browser encodes AVIF from one.
 * Every output the tests check is still decoded by the browser.
 */
import { deflateSync } from "node:zlib";

export interface Raster {
  width: number;
  height: number;
  /** RGBA, four bytes per pixel. */
  data: Uint8Array;
}

export interface Fixture {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

export type ImageType = "image/jpeg" | "image/png" | "image/webp" | "image/avif";

function raster(width: number, height: number, pixel: (x: number, y: number) => [number, number, number, number]): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) data.set(pixel(x, y), (y * width + x) * 4);
  }
  return { width, height, data };
}

const byte = (value: number) => Math.max(0, Math.min(255, Math.round(value)));

/** Smooth light, a few hard edges and seeded grain: behaves like a photograph under lossy coding. */
export function photo(width = 320, height = 240, seed = 1): Raster {
  let state = seed >>> 0 || 1;
  const grain = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state >>> 24) / 255 - 0.5;
  };
  return raster(width, height, (x, y) => {
    const u = x / width;
    const v = y / height;
    const sun = Math.max(0, 1 - Math.hypot(u - 0.7, v - 0.3) * 3);
    const ridge = v > 0.62 + 0.08 * Math.sin(u * 11 + seed) ? 1 : 0;
    const noise = grain() * 22;
    return [
      byte(40 + 150 * u + 90 * sun - 30 * ridge + noise),
      byte(60 + 120 * (1 - v) + 70 * sun + 25 * ridge + noise),
      byte(150 - 80 * v + 40 * Math.sin(u * 23) - 60 * ridge + noise),
      255,
    ];
  });
}

const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

function chunk(type: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  let crc = 0xffffffff;
  for (const value of body) crc = CRC_TABLE[(crc ^ value) & 255] ^ (crc >>> 8);
  const frame = Buffer.alloc(body.length + 8);
  frame.writeUInt32BE(data.length, 0);
  body.copy(frame, 4);
  frame.writeUInt32BE((crc ^ 0xffffffff) >>> 0, body.length + 4);
  return frame;
}

function pngFile(width: number, height: number, depth: number, colourType: number, rows: Uint8Array, level: number) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([depth, colourType, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows, { level })),
    chunk("IEND", new Uint8Array()),
  ]);
}

/** RGBA PNG, stored uncompressed by default so any real encoder can beat it. */
export function png(name: string, image: Raster = photo(), level = 0): Fixture {
  const stride = image.width * 4;
  const rows = new Uint8Array((stride + 1) * image.height);
  for (let y = 0; y < image.height; y += 1) {
    rows.set(image.data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  return { name, mimeType: "image/png", buffer: pngFile(image.width, image.height, 8, 6, rows, level) };
}

/** A flat grey PNG of any size: tiny on disk, and written as one byte a pixel so 40 megapixels stay cheap. */
export function flatPng(name: string, width: number, height: number): Fixture {
  const rows = Buffer.alloc((width + 1) * height, 128);
  for (let y = 0; y < height; y += 1) rows[y * (width + 1)] = 0; // each row's filter byte
  return { name, mimeType: "image/png", buffer: pngFile(width, height, 8, 0, rows, 9) };
}

/** The smallest possible PNG (67 bytes, one black pixel): no encoder can make it smaller. */
export function optimalPng(name: string): Fixture {
  return { name, mimeType: "image/png", buffer: pngFile(1, 1, 1, 0, new Uint8Array([0, 0]), 9) };
}

async function encoded(
  codec: "jpeg" | "webp" | "avif",
  name: string,
  image: Raster,
  quality: number,
): Promise<Fixture> {
  const { encode } = await import("./encode.mjs");
  const bytes = await encode(codec, image.data, image.width, image.height, quality);
  return { name, mimeType: `image/${codec}`, buffer: Buffer.from(bytes) };
}

export const jpeg = (name: string, image: Raster = photo(), quality = 98) => encoded("jpeg", name, image, quality);
export const webp = (name: string, image: Raster = photo(), quality = 98) => encoded("webp", name, image, quality);
export const avif = (name: string, image: Raster = photo(160, 120), quality = 95) => encoded("avif", name, image, quality);

/** A text file, whatever its name claims. */
export function text(name: string, mimeType = "text/plain"): Fixture {
  return { name, mimeType, buffer: Buffer.from("These are words, not pixels.\n") };
}

/** A PNG signature with nothing decodable behind it: passes intake, fails in the worker. */
export function corruptPng(name: string): Fixture {
  return {
    name,
    mimeType: "image/png",
    buffer: Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.from("not a valid image")]),
  };
}

/** The type the bytes say they are, read independently of the application's own sniffer. */
export function magicType(bytes: Uint8Array): ImageType | null {
  const ascii = (start: number, end: number) => Buffer.from(bytes.subarray(start, end)).toString("latin1");
  if (ascii(0, 8) === "\x89PNG\r\n\x1a\n") return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (ascii(4, 8) === "ftyp" && /avif|avis/.test(ascii(8, 64))) return "image/avif";
  return null;
}
