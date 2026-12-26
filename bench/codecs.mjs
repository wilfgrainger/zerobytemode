/**
 * Loads both sides of the benchmark, in Node or in a browser: the engine modules exactly as
 * shipped (src/engine-wasm) and the codecs they replaced (@jsquash, development only), called
 * with the settings the app used with them.
 */
const ENGINE = "src/engine-wasm";
const C = "node_modules/@jsquash";

/**
 * @param load  import a module by repository-relative path
 * @param bytes read a file by repository-relative path
 * @param only  codec families to load: "jpeg", "webp", "avif", "png"
 */
export async function loadCodecs(load, bytes, only) {
  const compile = async (path) => WebAssembly.compile(await bytes(path));
  const engine = async (name) => {
    const glue = await load(`${ENGINE}/zbm_${name}.js`);
    await glue.default({ module_or_path: await bytes(`${ENGINE}/zbm_${name}_bg.wasm`) });
    return glue;
  };
  const png = (output) => {
    const out = output.takeBytes();
    output.free();
    return out;
  };
  const codecs = {};

  if (only.includes("jpeg")) {
    const rust = await engine("jpeg");
    const c = await load(`${C}/jpeg/encode.js`);
    await c.init(await compile(`${C}/jpeg/codec/enc/mozjpeg_enc.wasm`));
    codecs.jpeg = {
      rust: (i, q) => rust.encodeJpeg(i.data, i.width, i.height, q),
      c: (i, q) => c.default(i, { quality: q }),
    };
  }
  if (only.includes("webp")) {
    const rust = await engine("webp");
    const c = await load(`${C}/webp/encode.js`);
    await c.init(await compile(`${C}/webp/codec/enc/webp_enc_simd.wasm`));
    codecs.webp = {
      rust: (i, q) => rust.encodeWebp(i.data, i.width, i.height, q),
      c: (i, q) => c.default(i, { quality: q }),
    };
    codecs.webpLossless = {
      rust: (i) => rust.encodeWebpLossless(i.data, i.width, i.height),
      // libwebp's simple lossless API uses quality (effort) 70 and method 4.
      c: (i) => c.default(i, { lossless: 1, quality: 70 }),
    };
  }
  if (only.includes("avif")) {
    const rust = await engine("avif");
    const c = await load(`${C}/avif/encode.js`);
    await c.init(await compile(`${C}/avif/codec/enc/avif_enc.wasm`));
    codecs.avif = {
      rust: (i, q) => rust.encodeAvif(i.data, i.width, i.height, q),
      c: (i, q) => c.default(i, { quality: q, speed: 6 }),
    };
  }
  if (only.includes("png")) {
    const rust = await engine("png");
    const c = await load(`${C}/oxipng/codec/pkg/squoosh_oxipng.js`);
    await c.default(await compile(`${C}/oxipng/codec/pkg/squoosh_oxipng_bg.wasm`));
    codecs.pngLossless = {
      rust: (i) => png(rust.optimisePngLossless(i.data, i.width, i.height)),
      c: (i) => c.optimise_raw(i.data, i.width, i.height, 3, false, false),
    };
    codecs.pngPalette = { rust: (i, q) => png(rust.compressPng(i.data, i.width, i.height, q, true)) };
  }
  return codecs;
}

/** The decoders used to score outputs (Node only). */
export async function loadDecoders(load, bytes, only) {
  const decoders = {};
  for (const [format, wasm] of [
    ["jpeg", "mozjpeg_dec"],
    ["webp", "webp_dec"],
    ["avif", "avif_dec"],
  ]) {
    if (!only.includes(format)) continue;
    const decoder = await load(`${C}/${format}/decode.js`);
    await decoder.init(await WebAssembly.compile(await bytes(`${C}/${format}/codec/dec/${wasm}.wasm`)));
    decoders[format] = decoder.default;
  }
  return decoders;
}
