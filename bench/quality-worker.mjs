/** One worker thread: encode each image at every quality with both codecs and score it. */
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parentPort, workerData } from "node:worker_threads";
import { loadCodecs, loadDecoders } from "./codecs.mjs";
import { bytes, cache, jpegFrame, load, scorer, toBytes, tool } from "./lib.mjs";

const { id, images, qualities, formats } = workerData;
const codecs = await loadCodecs(load, bytes, formats);
const decoders = await loadDecoders(load, bytes, formats);
const metric = scorer(id);

/** PSNR over RGB; the corpus is opaque. */
function psnr(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i += 4) {
    for (let c = 0; c < 3; c += 1) sum += (a[i + c] - b[i + c]) ** 2;
  }
  return sum === 0 ? 99 : 10 * Math.log10((255 * 255 * 3 * (a.length / 4)) / sum);
}

async function decodeLossless(format, file) {
  if (format === "webp") return (await decoders.webp(file.slice().buffer)).data;
  const [png, raw] = ["lossless.png", "lossless.rgba"].map((name) => join(cache, `${id}-${name}`));
  await writeFile(png, file);
  execFileSync(tool, ["decode", png, raw]);
  return readFile(raw);
}

for (const meta of images) {
  const image = { ...meta, data: new Uint8ClampedArray(await readFile(meta.path)) };
  const send = (record) => parentPort.postMessage({ image: image.name, ...record });

  for (const format of formats.filter((f) => f !== "png")) {
    for (const side of ["c", "rust"]) {
      for (const q of qualities[format][side]) {
        const out = toBytes(await codecs[format][side](image, q));
        const decoded = await decoders[format](out.slice().buffer);
        send({
          kind: "lossy",
          format,
          side,
          q,
          ...(format === "jpeg" ? jpegFrame(out) : {}),
          size: out.length,
          score: await metric.score(image, decoded.data),
          psnr: psnr(image.data, decoded.data),
        });
      }
    }
  }

  for (const [format, key] of [
    ["png", "pngLossless"],
    ["webp", "webpLossless"],
  ]) {
    if (!formats.includes(format)) continue;
    const c = toBytes(await codecs[key].c(image)).slice();
    const rust = toBytes(await codecs[key].rust(image)).slice();
    // "Lossless" is checked, not assumed: both files must decode to the input pixels.
    for (const [side, file] of Object.entries({ c, rust })) {
      if (!Buffer.from(await decodeLossless(format, file)).equals(Buffer.from(image.data.buffer))) {
        throw new Error(`${image.name}: the ${side} ${format} encoder was not lossless`);
      }
    }
    send({ kind: "lossless", format, c: c.length, rust: rust.length, identical: Buffer.from(c).equals(Buffer.from(rust)) });
  }

  if (formats.includes("webp")) {
    for (const q of qualities.webp.rust) {
      const c = Buffer.from(toBytes(await codecs.webp.c(image, q)));
      const rust = Buffer.from(toBytes(await codecs.webp.rust(image, q)));
      send({ kind: "identical", format: "webp", q, identical: c.equals(rust), c: c.length, rust: rust.length });
    }
  }

  if (formats.includes("png")) {
    const [fresh, previous] = ["new", "previous"].map((n) => join(cache, `${n}-${id}.png`));
    const [newMs, newPsnr, previousMs, previousPsnr] = execFileSync(
      tool,
      ["png", image.path, String(image.width), String(image.height), "82", fresh, previous],
      { encoding: "utf8" },
    ).trim().split(" ").map(Number);
    const side = async (path, ms, psnr) => {
      const raw = join(cache, `palette-${id}.rgba`);
      execFileSync(tool, ["decode", path, raw]);
      return { size: (await readFile(path)).length, ms, psnr, score: await metric.score(image, await readFile(raw)) };
    };
    send({ kind: "palette", new: await side(fresh, newMs, newPsnr), previous: await side(previous, previousMs, previousPsnr) });
  }
}
metric.end();
parentPort.postMessage({ done: true });
