/** Shared helpers for the Node side of the benchmark. */
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";

export const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
export const cache = join(root, "bench", ".cache");
export const tool = join(root, "bench", "metric", "target", "release", "zbm-bench");

export const load = (path) => import(pathToFileURL(join(root, path)).href);
export const bytes = (path) => readFile(join(root, path));

// The C codecs' decoders construct ImageData, which Node does not have.
globalThis.ImageData ??= class {
  constructor(data, width, height) {
    Object.assign(this, { data, width, height });
  }
};

export const toBytes = (out) =>
  out instanceof ArrayBuffer ? new Uint8Array(out) : new Uint8Array(out.buffer, out.byteOffset, out.byteLength);

/** Chroma subsampling and scan count of a three-component JPEG, read from its SOF and SOS markers. */
export function jpegFrame(file) {
  let chroma;
  let scans = 0;
  for (let i = 2; i + 3 < file.length; ) {
    const marker = file[i] === 0xff ? file[i + 1] : null;
    // Between markers, and in entropy-coded data, where 0xFF is followed by 0x00 or a restart.
    if (marker === null || marker === 0xff) i += 1;
    else if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7)) i += 2;
    else if (marker === 0xd9) break;
    else {
      if (marker >= 0xc0 && marker <= 0xc2) {
        // Luma's sampling factors; both chroma components must be 1×1.
        const factors = [file[i + 11], file[i + 14], file[i + 17]];
        chroma = factors[1] === 0x11 && factors[2] === 0x11 ? { 0x11: "4:4:4", 0x21: "4:2:2", 0x22: "4:2:0" }[factors[0]] : undefined;
      }
      if (marker === 0xda) scans += 1;
      i += 2 + ((file[i + 2] << 8) | file[i + 3]);
    }
  }
  if (!chroma || !scans) throw new Error("Unrecognised JPEG layout");
  return { chroma, scans };
}

export function buildTool() {
  execFileSync("cargo", ["build", "--release", "--locked"], {
    cwd: join(root, "bench", "metric"),
    stdio: ["ignore", "ignore", "inherit"],
  });
}

const sha256 = (data) => createHash("sha256").update(data).digest("hex");

/** Download the corpus once and verify every file. Returns null if it cannot be fetched. */
export async function fetchCorpus() {
  const manifest = JSON.parse(await readFile(join(root, "bench", "corpus.json"), "utf8"));
  const dir = join(cache, "kodak");
  await mkdir(dir, { recursive: true });
  for (const file of manifest.files) {
    const path = join(dir, file.name);
    if (existsSync(path) && sha256(await readFile(path)) === file.sha256) continue;
    try {
      // curl honours the proxy and CA settings of CI and development machines.
      execFileSync("curl", ["-sSfL", "--retry", "3", "--max-time", "120", "-o", path, manifest.baseUrl + file.name]);
    } catch (error) {
      console.warn(`Could not fetch ${file.name}: ${error.message}`);
      return null;
    }
    if (sha256(await readFile(path)) !== file.sha256) throw new Error(`Checksum mismatch for ${file.name}`);
  }
  return { name: manifest.name, synthetic: false, files: manifest.files.map((file) => join(dir, file.name)) };
}

/** Decode a PNG into {name, data, width, height, path} with raw RGBA also written to disk. */
export async function decodeImage(png) {
  const name = png.split("/").pop().replace(/\.png$/, "");
  const path = join(cache, "raw", `${name}.rgba`);
  await mkdir(join(cache, "raw"), { recursive: true });
  const [width, height] = execFileSync(tool, ["decode", png, path], { encoding: "utf8" }).trim().split(" ").map(Number);
  return { name, width, height, path, data: new Uint8ClampedArray(await readFile(path)) };
}

/** Deterministic stand-ins, used only when the photographs cannot be fetched. */
export async function syntheticImages(count) {
  await mkdir(join(cache, "raw"), { recursive: true });
  const images = [];
  for (let n = 0; n < count; n += 1) {
    const [width, height] = [768, 512];
    const data = new Uint8ClampedArray(width * height * 4);
    let seed = 0x1234567 + n;
    const noise = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) % 13;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 4;
        data[i] = 128 + 90 * Math.sin((x + n * 31) / 37) * Math.cos(y / 53) + noise();
        data[i + 1] = 110 + 70 * Math.sin((x + y) / (61 + n)) + 30 * Math.sin(y / 11) + noise();
        data[i + 2] = 140 + 80 * Math.cos(x / 23 - y / (41 + n)) + noise();
        data[i + 3] = 255;
      }
    }
    const name = `synthetic${n + 1}`;
    const path = join(cache, "raw", `${name}.rgba`);
    await writeFile(path, data);
    images.push({ name, width, height, path, data });
  }
  return images;
}

/**
 * A deterministic screenshot-like graphic (flat panels, text-like marks, a gradient): what
 * lossless formats are used for, and unlike anything in a photograph corpus.
 */
export async function screenshotImage() {
  const [width, height] = [1280, 800];
  const data = new Uint8ClampedArray(width * height * 4);
  let seed = 1;
  const random = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const sidebar = x < 240;
      const header = y < 64;
      data.set(sidebar ? [36, 40, 48, 255] : [245, header ? 232 : 245, header ? 255 - x / 16 : 246, 255], (y * width + x) * 4);
    }
  }
  const colours = [[20, 20, 30], [200, 60, 60], [30, 140, 90], [90, 90, 200]];
  for (let mark = 0; mark < 4000; mark += 1) {
    const x = (random() * (width - 12)) | 0;
    const y = (random() * (height - 12)) | 0;
    const colour = colours[(random() * 4) | 0];
    for (let row = 0; row < 9; row += 1) {
      for (let i = 0; i < 2 + ((random() * 5) | 0); i += 1) data.set(colour, ((y + row) * width + x + i) * 4);
    }
  }
  await mkdir(join(cache, "raw"), { recursive: true });
  const path = join(cache, "raw", "screenshot.rgba");
  await writeFile(path, data);
  return { name: "screenshot", width, height, path };
}

/** A persistent SSIMULACRA2 scorer. `score(image, decodedRgba)` resolves to a number. */
export function scorer(id) {
  const child = spawn(tool, ["score"], { stdio: ["pipe", "pipe", "inherit"] });
  const waiting = [];
  createInterface({ input: child.stdout }).on("line", (line) => waiting.shift()(Number(line)));
  const scratch = join(cache, `decoded-${id}.rgba`);
  return {
    async score(image, decoded) {
      await writeFile(scratch, decoded);
      return new Promise((done) => {
        waiting.push(done);
        child.stdin.write(`${image.path}\t${scratch}\t${image.width}\t${image.height}\n`);
      });
    },
    end: () => child.stdin.end(),
  };
}

export const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;
export const geomean = (values) => Math.exp(mean(values.map(Math.log)));
export const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
