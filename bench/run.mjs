/**
 * `npm run bench`: builds the engine, fetches the photographs, compares every Rust encoder
 * with the codec it replaced (size at equal SSIMULACRA2, and encode time in Chromium), then
 * writes docs/BENCHMARKS.md and src/lib/benchmark.ts. `--quick` uses fewer images and writes
 * nothing.
 */
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { browserTimings } from "./browser.mjs";
import {
  buildTool,
  cache,
  decodeImage,
  fetchCorpus,
  median,
  root,
  screenshotImage,
  syntheticImages,
  tool,
} from "./lib.mjs";
import { writeReport } from "./report.mjs";

const quick = process.argv.includes("--quick");
const started = Date.now();
const log = (message) => console.log(`[bench ${((Date.now() - started) / 1000).toFixed(0)}s] ${message}`);

log("building the engine");
execFileSync("node", [join(root, "scripts", "build-engine.mjs")], { stdio: ["ignore", "ignore", "inherit"] });
buildTool();

const corpus = await fetchCorpus();
let images;
if (corpus) {
  const files = quick ? corpus.files.filter((_, i) => i % 6 === 0) : corpus.files;
  images = [];
  for (const file of files) images.push(await decodeImage(file));
} else {
  log("photographs unavailable: using synthetic fixtures (results are labelled as synthetic)");
  images = await syntheticImages(quick ? 3 : 8);
}

/** Quality settings compared. "c" are app settings; "rust" covers the scores they reach. */
const TARGET_QUALITIES = [50, 65, 75, 82, 90];
const qualities = {
  jpeg: { c: TARGET_QUALITIES, rust: [30, 40, 50, 65, 75, 82, 90, 95] },
  webp: { c: TARGET_QUALITIES, rust: [30, 40, 50, 65, 75, 82, 90, 95] },
  avif: { c: TARGET_QUALITIES, rust: [30, 40, 50, 65, 75, 82, 90, 96, 100] },
};

/** Encode and score `list` on its own thread, adding to `records`. */
function score(id, list, wanted, formats) {
  return new Promise((done, fail) => {
    const worker = new Worker(new URL("./quality-worker.mjs", import.meta.url), {
      workerData: { id, images: list.map(({ name, width, height, path }) => ({ name, width, height, path })), qualities: wanted, formats },
    });
    worker.on("message", (message) => {
      if (message.done) done();
      else records.push(message);
    });
    worker.on("error", fail);
    worker.on("exit", (code) => code && fail(new Error(`worker exited with ${code}`)));
  });
}

const threads = Math.max(1, Math.min(4, availableParallelism(), images.length));
log(`scoring ${images.length} images on ${threads} threads`);
const records = [];
await Promise.all(
  Array.from({ length: threads }, (_, id) =>
    score(id, images.filter((_, i) => i % threads === id), qualities, ["jpeg", "webp", "avif", "png"]),
  ),
);
// The graphic is used by the lossless formats only; this also checks they are exact on it.
const screenshot = await screenshotImage();
const none = { c: [], rust: [] };
await score("graphic", [screenshot], { jpeg: none, webp: none, avif: none }, ["webp", "png"]);
records.sort((a, b) => a.image.localeCompare(b.image));

/** A 3072×2048 composite of photographs, for timing at about 6 megapixels. */
async function composite(sources) {
  const [width, height] = [3072, 2048];
  const data = new Uint8ClampedArray(width * height * 4);
  const landscape = sources.filter((image) => image.width === 768);
  for (let row = 0; row < 4; row += 1) {
    for (let column = 0; column < 4; column += 1) {
      const tile = landscape[(row * 4 + column) % landscape.length];
      for (let y = 0; y < 512; y += 1) {
        data.set(tile.data.subarray(y * 768 * 4, (y + 1) * 768 * 4), ((row * 512 + y) * width + column * 768) * 4);
      }
    }
  }
  const path = join(cache, "raw", "composite.rgba");
  await writeFile(path, data);
  return { name: "composite", width, height, path };
}

const timingImages = images.filter((_, i) => i % Math.max(1, Math.floor(images.length / 8)) === 0).slice(0, 8);
const repeats = quick ? 1 : 3;

/** Median native encode time of each Rust encoder over the given images. */
function nativeTimings(list, encoders) {
  const times = Object.fromEntries(encoders.map((name) => [name, []]));
  for (const image of list) {
    const out = execFileSync(
      tool,
      ["time", image.path, String(image.width), String(image.height), "82", String(repeats), ...encoders],
      { encoding: "utf8" },
    );
    for (const line of out.trim().split("\n")) {
      const [name, ...values] = line.split(" ");
      times[name].push(...values.map(Number));
    }
  }
  return Object.fromEntries(Object.entries(times).map(([name, values]) => [name, median(values)]));
}

log("timing natively");
const native = {
  photo: nativeTimings(timingImages, ["jpeg", "webp", "avif", "png-lossless", "webp-lossless", "png-palette"]),
  graphic: nativeTimings([screenshot], ["png-lossless", "webp-lossless"]),
};

log("timing in Chromium");
const timings = await browserTimings([
  { label: "photo", images: timingImages, repeats },
  { label: "graphic", images: [screenshot], repeats, codecs: ["pngLossless", "webpLossless"] },
  ...(quick ? [] : [{ label: "large", images: [await composite(images)], repeats: 1 }]),
]);

await writeReport({ records, timings, native, images, corpus, quick, timingImages: timingImages.length });
log("done");
