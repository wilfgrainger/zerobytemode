/**
 * Runs one of the built encoders in Node. The wasm-bindgen glue is an ES module in a file
 * Playwright would load as CommonJS, so it is imported from its source text.
 */
import { readFile } from "node:fs/promises";

const EXPORTS = { jpeg: "encodeJpeg", webp: "encodeWebp", avif: "encodeAvif" };

/**
 * @param {"jpeg" | "webp" | "avif"} codec
 * @param {Uint8Array} rgba
 * @returns {Promise<Uint8Array>}
 */
export async function encode(codec, rgba, width, height, quality) {
  const directory = new URL("../../../src/engine-wasm/", import.meta.url);
  const source = await readFile(new URL(`zbm_${codec}.js`, directory));
  const glue = await import(`data:text/javascript;base64,${source.toString("base64")}`);
  glue.initSync({ module: await readFile(new URL(`zbm_${codec}_bg.wasm`, directory)) });
  return glue[EXPORTS[codec]](rgba, width, height, quality);
}
