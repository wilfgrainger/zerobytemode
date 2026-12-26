/**
 * Encode timings in Chromium, the engine the app runs in. Each codec pair encodes the same
 * pixels at quality 82, single-threaded, after one untimed warm-up. Output sizes of the last
 * image are returned too: they cover the large-image path of the PNG writer.
 */
import { chromium } from "@playwright/test";
import { join } from "node:path";
import { root } from "./lib.mjs";

const ORIGIN = "http://bench.invalid";
const PAGE = `<!doctype html><meta charset="utf-8"><script type="importmap">
{"imports":{"wasm-feature-detect":"/node_modules/wasm-feature-detect/dist/esm/index.js"}}</script>`;
const TYPES = { ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm" };

/** @param sets [{label, images: [{name, width, height, path}], repeats, codecs?}] */
export async function browserTimings(sets) {
  const browser = await chromium.launch();
  const context = await browser.newContext();
  await context.route(`${ORIGIN}/**`, (route) => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname).slice(1);
    if (!path) return route.fulfill({ contentType: "text/html", body: PAGE });
    if (path.includes("..")) return route.abort();
    const extension = path.slice(path.lastIndexOf("."));
    return route.fulfill({ path: join(root, path), contentType: TYPES[extension] ?? "application/octet-stream" });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(0);
  await page.goto(`${ORIGIN}/`);
  const relative = sets.map((set) => ({
    ...set,
    images: set.images.map(({ width, height, path }) => ({ width, height, path: path.slice(root.length + 1) })),
  }));
  const results = await page.evaluate(async (sets) => {
    const { loadCodecs } = await import("/bench/codecs.mjs");
    const bytes = async (path) => (await fetch(`/${path}`)).arrayBuffer();
    const codecs = await loadCodecs((path) => import(`/${path}`), bytes, ["jpeg", "webp", "avif", "png"]);
    const out = {};
    for (const set of sets) {
      const images = [];
      for (const meta of set.images) {
        images.push({ ...meta, data: new Uint8ClampedArray(await bytes(meta.path)) });
      }
      // What a browser would save the first image as: the "input" of the size ratios.
      const first = images[0];
      const canvas = new OffscreenCanvas(first.width, first.height);
      canvas.getContext("2d").putImageData(new ImageData(first.data.slice(), first.width, first.height), 0, 0);
      out[set.label] = { inputBytes: (await canvas.convertToBlob({ type: "image/png" })).size };
      for (const [name, sides] of Object.entries(codecs)) {
        if (set.codecs && !set.codecs.includes(name)) continue;
        for (const [side, encode] of Object.entries(sides)) {
          await encode(images[0], 82);
          const times = [];
          let size = 0;
          for (let repeat = 0; repeat < set.repeats; repeat += 1) {
            for (const image of images) {
              const started = performance.now();
              const output = await encode(image, 82);
              times.push(performance.now() - started);
              size = output.byteLength;
            }
          }
          times.sort((a, b) => a - b);
          const mid = times.length >> 1;
          const pair = (out[set.label][name] ??= { bytes: {} });
          pair[side] = times.length % 2 ? times[mid] : (times[mid - 1] + times[mid]) / 2;
          pair.bytes[side] = size;
        }
      }
    }
    return out;
  }, relative);
  const version = browser.version();
  await browser.close();
  return { version, results };
}
