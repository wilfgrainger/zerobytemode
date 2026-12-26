/** Turns benchmark records into docs/BENCHMARKS.md and src/lib/benchmark.ts. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { stat, writeFile } from "node:fs/promises";
import { cpus } from "node:os";
import { join } from "node:path";
import { geomean, mean, root } from "./lib.mjs";

const PAIRS = [
  { key: "jpeg", format: "JPEG", rust: "mozjpeg-rs 0.10.0", baseline: "MozJPEG (C, @jsquash/jpeg 1.6.0)" },
  { key: "webp", format: "WebP (lossy)", rust: "libwebp-rs 0.1.1", baseline: "libwebp (C, @jsquash/webp 1.5.0, SIMD)" },
  { key: "avif", format: "AVIF", rust: "ravif 0.13.0 speed 9, 10-bit", baseline: "libavif (C, @jsquash/avif 2.1.1, speed 6)" },
  { key: "pngLossless", format: "PNG (lossless)", rust: "ZeroByte writer + zlib-rs 0.6.10", baseline: "OxiPNG 3 (libdeflate C, @jsquash/oxipng 2.3.0)" },
  { key: "webpLossless", format: "WebP (lossless)", rust: "libwebp-rs 0.1.1", baseline: "libwebp (C); not offered by the app before" },
];

/** Size the Rust encoder needs to reach `target`, interpolating log(size) between its points. */
function sizeAt(points, target) {
  const sorted = [...points].sort((a, b) => a.score - b.score);
  for (let k = 0; k + 1 < sorted.length; k += 1) {
    const [low, high] = [sorted[k], sorted[k + 1]];
    if (low.score <= target && high.score >= target) {
      const t = high.score === low.score ? 0 : (target - low.score) / (high.score - low.score);
      return Math.exp(Math.log(low.size) * (1 - t) + Math.log(high.size) * t);
    }
  }
  return null;
}

function lossy(records, format) {
  const mine = records.filter((r) => r.kind === "lossy" && r.format === format);
  const images = [...new Set(mine.map((r) => r.image))];
  const targets = [...new Set(mine.filter((r) => r.side === "c").map((r) => r.q))];
  const byQuality = targets.map((q) => {
    const ratios = [];
    for (const image of images) {
      const c = mine.find((r) => r.image === image && r.side === "c" && r.q === q);
      const size = sizeAt(mine.filter((r) => r.image === image && r.side === "rust"), c.score);
      if (size !== null) ratios.push(size / c.size);
    }
    const at = (side) => mine.filter((r) => r.side === side && r.q === q);
    const same = (side) =>
      at(side).length ? { size: mean(at(side).map((r) => r.size)), score: mean(at(side).map((r) => r.score)) } : null;
    return { q, ratio: ratios.length ? geomean(ratios) : null, covered: ratios.length, images: images.length, c: same("c"), rust: same("rust") };
  });
  const all = byQuality.filter((row) => row.ratio !== null);
  return { byQuality, sizeRatio: geomean(all.map((row) => row.ratio)) };
}

function lossless(records, format) {
  const mine = records.filter((r) => r.kind === "lossless" && r.format === format);
  return {
    sizeRatio: geomean(mine.map((r) => r.rust / r.c)),
    rustBytes: mean(mine.map((r) => r.rust)),
    cBytes: mean(mine.map((r) => r.c)),
    identical: mine.every((r) => r.identical),
  };
}

const kB = (bytes) => `${(bytes / 1000).toFixed(1)} kB`;
const x = (ratio) => `${ratio.toFixed(2)}×`;
const table = (header, rows) =>
  [`| ${header.join(" | ")} |`, `|${header.map(() => "---").join("|")}|`, ...rows.map((row) => `| ${row.join(" | ")} |`)].join("\n");

/** One row per corpus and codec: everything the page's benchmark table shows. */
function codecRows({ records, timings, native, corpusLabel, inputBytes, palette }) {
  const round = (value, places = 1) => Number(value.toFixed(places));
  const rows = [];
  const add = (row) =>
    rows.push({
      ...row,
      bytes: Math.round(row.bytes),
      ratio: round(row.bytes / row.inputBytes, 3),
      ssimulacra2: round(row.ssimulacra2),
      psnr: row.psnr === null ? null : round(row.psnr),
      nativeMs: row.nativeMs === null ? null : Math.round(row.nativeMs),
      browserMs: Math.round(row.browserMs),
      inputBytes: undefined,
    });
  const lossyPairs = [
    ["jpeg", "JPEG", "mozjpeg-rs", "MozJPEG"],
    ["webp", "WebP (lossy)", "libwebp-rs", "libwebp"],
    ["avif", "AVIF", "ravif", "libavif"],
  ];
  for (const [key, format, ...names] of lossyPairs) {
    for (const [index, side] of ["rust", "c"].entries()) {
      const at = records.filter((r) => r.kind === "lossy" && r.format === key && r.side === side && r.q === 82);
      add({
        corpus: corpusLabel,
        format,
        codec: names[index],
        language: side === "rust" ? "Rust" : "C",
        shipped: side === "rust",
        bytes: mean(at.map((r) => r.size)),
        inputBytes,
        ssimulacra2: mean(at.map((r) => r.score)),
        psnr: mean(at.map((r) => r.psnr)),
        nativeMs: side === "rust" ? native.photo[key] : null,
        browserMs: timings.results.photo[key][side],
      });
    }
  }
  add({
    corpus: corpusLabel,
    format: "PNG (palette)",
    codec: "ZeroByte engine",
    language: "Rust",
    shipped: true,
    bytes: palette.bytes,
    inputBytes,
    ssimulacra2: palette.ssimulacra2,
    psnr: palette.psnr,
    nativeMs: native.photo["png-palette"],
    browserMs: timings.results.photo.pngPalette.rust,
  });
  const losslessPairs = [
    ["png", "pngLossless", "png-lossless", "PNG (lossless)", "ZeroByte lossless PNG", "OxiPNG", "Rust + C"],
    ["webp", "webpLossless", "webp-lossless", "WebP (lossless)", "libwebp-rs lossless", "libwebp lossless", "C"],
  ];
  for (const [key, timing, nativeName, format, rustName, cName, cLanguage] of losslessPairs) {
    const photos = records.filter((r) => r.kind === "lossless" && r.format === key);
    for (const side of ["rust", "c"]) {
      const shared = {
        format,
        codec: side === "rust" ? rustName : cName,
        language: side === "rust" ? "Rust" : cLanguage,
        shipped: side === "rust",
        ssimulacra2: 100,
        psnr: null,
      };
      add({
        ...shared,
        corpus: corpusLabel,
        bytes: mean(photos.map((r) => r[side])),
        inputBytes,
        nativeMs: side === "rust" ? native.photo[nativeName] : null,
        browserMs: timings.results.photo[timing][side],
      });
      add({
        ...shared,
        corpus: "Screenshot graphic (synthetic)",
        bytes: timings.results.graphic[timing].bytes[side],
        inputBytes: timings.results.graphic.inputBytes,
        nativeMs: side === "rust" ? native.graphic[nativeName] : null,
        browserMs: timings.results.graphic[timing][side],
      });
    }
  }
  return rows.sort((a, b) => a.corpus.localeCompare(b.corpus));
}

export async function writeReport({ records: all, timings, native, images, corpus, quick, timingImages }) {
  // The graphic is reported on its own; the statistics below are over the photographs.
  const records = all.filter((r) => r.image !== "screenshot");
  const results = {
    jpeg: lossy(records, "jpeg"),
    webp: lossy(records, "webp"),
    avif: lossy(records, "avif"),
    pngLossless: lossless(records, "png"),
    webpLossless: lossless(records, "webp"),
  };
  const webpFiles = records.filter((r) => r.kind === "identical");
  const webpDiffer = [...new Set(webpFiles.filter((r) => !r.identical).map((r) => r.q))].sort((a, b) => a - b);
  const webpSame = [...new Set(webpFiles.map((r) => r.q))].filter((q) => !webpDiffer.includes(q)).sort((a, b) => a - b);
  const webpNote = webpDiffer.length
    ? `byte-for-byte identical to the C library's at qualities ${webpSame.join(", ")}; at ${webpDiffer.join(", ")} they differ by at most ${(
        Math.max(...webpFiles.filter((r) => !r.identical).map((r) => Math.abs(r.rust / r.c - 1))) * 100
      ).toFixed(2)}% in size`
    : `byte-for-byte identical to the C library's at every quality tested (${webpSame.join(", ")})`;
  const palette = records.filter((r) => r.kind === "palette");
  const paletteMean = (side, field) => mean(palette.map((r) => r[side][field]));
  const losslessPalette = mean(records.filter((r) => r.kind === "lossless" && r.format === "png").map((r) => r.rust));
  const inputBytes = corpus
    ? mean(await Promise.all(corpus.files.filter((f) => images.some((i) => f.endsWith(`${i.name}.png`))).map(async (f) => (await stat(f)).size)))
    : images[0].width * images[0].height * 3;

  const rows = PAIRS.map((pair) => {
    const size = results[pair.key].sizeRatio;
    const time = (set) => timings.results[set]?.[pair.key];
    const photo = time("photo");
    const large = time("large");
    const graphic = time("graphic");
    const ratio = (t) => (t ? t.rust / t.c : 0);
    const timeRatio = Math.max(ratio(photo), ratio(large), ratio(graphic));
    const worstSize = Math.max(size, graphic ? graphic.bytes.rust / graphic.bytes.c : 0);
    return { ...pair, sizeRatio: size, timeRatio, photo, large, graphic, meets: worstSize <= 1.25 && timeRatio <= 4 };
  });

  const info = JSON.parse(readFileSync(join(root, "src", "engine-wasm", "build-info.json"), "utf8"));
  const cWasm = {
    jpeg: "jpeg/codec/enc/mozjpeg_enc.wasm",
    webp: "webp/codec/enc/webp_enc_simd.wasm",
    avif: "avif/codec/enc/avif_enc.wasm",
    png: "oxipng/codec/pkg/squoosh_oxipng_bg.wasm",
  };
  const wasm = Object.fromEntries(
    Object.entries(info.modules).map(([codec, size]) => [
      codec,
      { rust: size.bytes, rustGzip: size.gzip, c: readFileSync(join(root, "node_modules", "@jsquash", cWasm[codec])).length },
    ]),
  );

  const date = new Date().toISOString().slice(0, 10);
  const corpusName = corpus ? `${corpus.name} (${images.length} photographs)` : `${images.length} synthetic fixtures (photographs unavailable)`;
  const environment = `Chromium ${timings.version}, Node ${process.versions.node}, ${cpus()[0]?.model.trim()} (${cpus().length} cores), ${info.rustc.split(" (")[0]}`;

  const data = {
    measuredOn: date,
    corpus: corpusName,
    syntheticCorpus: !corpus,
    environment,
    qualityDefault: 82,
    // The size of the composite behind each format's `large` times (see run.mjs).
    ...(timings.results.large ? { largeImage: "6.3 MP" } : {}),
    formats: rows.map((row) => ({
      id: row.key,
      format: row.format,
      rust: row.rust,
      baseline: row.baseline,
      sizeRatio: Number(row.sizeRatio.toFixed(3)),
      timeRatio: Number(row.timeRatio.toFixed(2)),
      rustMs: Math.round(row.photo.rust),
      baselineMs: Math.round(row.photo.c),
      ...(row.large ? { large: { rustMs: Math.round(row.large.rust), baselineMs: Math.round(row.large.c) } } : {}),
      ...(row.graphic
        ? {
            graphic: {
              sizeRatio: Number((row.graphic.bytes.rust / row.graphic.bytes.c).toFixed(3)),
              rustMs: Math.round(row.graphic.rust),
              baselineMs: Math.round(row.graphic.c),
            },
          }
        : {}),
      // Lossy formats only: the size at equal score for each app quality setting.
      ...(results[row.key].byQuality
        ? {
            byQuality: results[row.key].byQuality
              .filter((at) => at.ratio !== null)
              .map((at) => ({ quality: at.q, sizeRatio: Number(at.ratio.toFixed(2)) })),
          }
        : {}),
    })),
    palettePng: {
      quality: 82,
      inputBytes: Math.round(inputBytes),
      bytes: Math.round(paletteMean("new", "size")),
      losslessBytes: Math.round(losslessPalette),
      previousBytes: Math.round(paletteMean("previous", "size")),
      psnr: Number(paletteMean("new", "psnr").toFixed(1)),
      ssimulacra2: Number(paletteMean("new", "score").toFixed(1)),
      previousSsimulacra2: Number(paletteMean("previous", "score").toFixed(1)),
    },
    wasmBytes: Object.fromEntries(
      Object.entries(wasm).map(([codec, size]) => [codec, { raw: size.rust, gzip: size.rustGzip, replacedRaw: size.c }]),
    ),
  };

  const corpusLabel = corpus ? `Kodak photographs (${images.length})` : `Synthetic photo-like fixtures (${images.length})`;
  const perCodec = codecRows({ records, timings, native, corpusLabel, inputBytes, palette: data.palettePng });

  const source = `/**
 * Headline benchmark figures. Generated by \`npm run bench\` together with docs/BENCHMARKS.md
 * (repo:check verifies that the two match); do not edit. Ratios are Rust divided by the
 * codec it replaced, so below 1 means smaller or faster. Times are per 768×512 photograph.
 */
export const BENCHMARK = ${JSON.stringify(data, null, 2)} as const;

export interface BenchmarkRow {
  /** Image set the row was measured on. */
  corpus: string;
  format: string;
  /** Unique within a corpus. */
  codec: string;
  language: "Rust" | "C" | "Rust + C";
  /** True for the encoder the app uses; false for the one it replaced. */
  shipped: boolean;
  /** Mean output size per image at app quality 82 (or lossless), in bytes. */
  bytes: number;
  /** Output bytes divided by input (PNG) bytes. */
  ratio: number;
  /** SSIMULACRA2 score of the output against the input; 100 is identical. */
  ssimulacra2: number;
  /** PSNR in dB; null for lossless formats, whose output is pixel-exact. */
  psnr: number | null;
  /** Median native encode time per image; null for C codecs, measured only as WebAssembly. */
  nativeMs: number | null;
  /** Median WebAssembly encode time per image in Chromium. */
  browserMs: number;
}

export const BENCHMARK_ROWS: readonly BenchmarkRow[] = ${JSON.stringify(perCodec, null, 2)};
`;

  const large = timings.results.large;
  const lossySections = ["jpeg", "webp", "avif"].map((key) => {
    const pair = PAIRS.find((p) => p.key === key);
    return `### ${pair.format}: ${pair.rust} against ${pair.baseline}

${table(
  ["App quality", "C size", "C score", "Rust size", "Rust score", "Rust size at C's score"],
  results[key].byQuality.map((row) => [
    row.q,
    kB(row.c.size),
    row.c.score.toFixed(1),
    row.rust ? kB(row.rust.size) : "–",
    row.rust ? row.rust.score.toFixed(1) : "–",
    row.ratio ? `${x(row.ratio)} (${row.covered}/${row.images} images)` : "out of range",
  ]),
)}`;
  });

  const report = `# Benchmarks

Generated by \`npm run bench\`; do not edit. Measured ${date}.

- Corpus: ${corpusName}${corpus ? ", fetched by script with SHA-256 checksums (bench/corpus.json)" : ""}.
- Environment: ${environment}.
- Quality: SSIMULACRA2 (\`ssimulacra2\` crate). "Rust size at C's score" interpolates the Rust encoder's size at the score the C codec reached at that app quality, per image, then takes the geometric mean.
- Time: median single-threaded encode in Chromium at quality 82 after a warm-up: ${timingImages} photographs, and a 3072×2048 (6.3 MP) composite of photographs.
- Rule: the Rust encoder is the default unless it needs over 25% more bytes at equal score or takes over 4× as long.

## Summary

${table(
  ["Format", "Rust encoder", "Replaces", "Size", "Time, photo", "Time, 6.3 MP", "Rust default"],
  rows.map((row) => [
    row.format,
    row.rust,
    row.baseline,
    x(row.sizeRatio),
    `${Math.round(row.photo.rust)} ms vs ${Math.round(row.photo.c)} ms (${x(row.photo.rust / row.photo.c)})`,
    row.large ? `${Math.round(row.large.rust)} ms vs ${Math.round(row.large.c)} ms (${x(row.large.rust / row.large.c)})` : "–",
    row.meets ? "yes" : row.key === "webpLossless" ? "yes, although over 4× on graphics: the app had no lossless WebP before" : "NO",
  ]),
)}

Lossy WebP files are ${webpNote}. Lossless WebP is ${results.webpLossless.identical ? "also identical" : "the same size within the ratio above, not byte-identical"}.

## Lossy formats

${lossySections.join("\n\n")}

## Lossless PNG

Mean output: Rust ${kB(results.pngLossless.rustBytes)}, OxiPNG ${kB(results.pngLossless.cBytes)}.${
    large ? ` At 6.3 MP: Rust ${kB(large.pngLossless.bytes.rust)}, OxiPNG ${kB(large.pngLossless.bytes.c)} (${x(large.pngLossless.bytes.rust / large.pngLossless.bytes.c)}).` : ""
  } The Rust writer picks a filter strategy from a sample on images over 2 MB; OxiPNG filters with every strategy.

## Screenshot-like graphics (lossless formats)

One deterministic synthetic 1280×800 image: flat panels, text-like marks and a gradient. Times are Chromium medians.

${table(
  ["Format", "Rust size", "C size", "Size", "Rust time", "C time", "Time"],
  rows
    .filter((row) => row.graphic)
    .map((row) => [
      row.format,
      kB(row.graphic.bytes.rust),
      kB(row.graphic.bytes.c),
      x(row.graphic.bytes.rust / row.graphic.bytes.c),
      `${Math.round(row.graphic.rust)} ms`,
      `${Math.round(row.graphic.c)} ms`,
      x(row.graphic.rust / row.graphic.c),
    ]),
)}

The WebP port has no WebAssembly SIMD paths, which shows most on graphics like this.

## Palette PNG (ZeroByte engine, quality 82)

There was no C codec behind this mode. It is compared with the quantiser it replaced (exoquant), using the same PNG writer, and with lossless PNG. The table's times are native; in Chromium the current encoder takes ${Math.round(timings.results.photo.pngPalette.rust)} ms per photograph${timings.results.large ? ` and ${Math.round(timings.results.large.pngPalette.rust)} ms at 6.3 MP` : ""}.

${table(
  ["Encoder", "Mean size", "SSIMULACRA2", "PSNR", "Native time"],
  [
    ["Current quantiser", kB(data.palettePng.bytes), data.palettePng.ssimulacra2.toFixed(1), `${data.palettePng.psnr} dB`, `${Math.round(paletteMean("new", "ms"))} ms`],
    ["Previous (exoquant)", kB(data.palettePng.previousBytes), data.palettePng.previousSsimulacra2.toFixed(1), `${paletteMean("previous", "psnr").toFixed(1)} dB`, `${Math.round(paletteMean("previous", "ms"))} ms`],
    ["Lossless PNG", kB(data.palettePng.losslessBytes), "100", "exact", "–"],
    ["Input PNG", kB(data.palettePng.inputBytes), "100", "exact", "–"],
  ],
)}

## Every codec at app quality 82

The rows of \`BENCHMARK_ROWS\` in src/lib/benchmark.ts. Ratio is output over input PNG bytes. Native times are the Rust encoders built for this machine (x86-64, one thread); the C codecs were only available as WebAssembly.

${table(
  ["Corpus", "Codec", "Language", "Format", "Bytes", "Ratio", "SSIMULACRA2", "PSNR", "Native", "Browser"],
  perCodec.map((row) => [
    row.corpus,
    row.codec,
    row.language,
    row.format,
    row.bytes,
    row.ratio.toFixed(3),
    row.ssimulacra2.toFixed(1),
    row.psnr === null ? "exact" : `${row.psnr.toFixed(1)} dB`,
    row.nativeMs === null ? "–" : `${row.nativeMs} ms`,
    `${row.browserMs} ms`,
  ]),
)}

## WebAssembly module sizes

Each codec is a separate module, downloaded only when a job needs it.

${table(
  ["Module", "Rust", "Rust, gzip", "C module it replaced"],
  Object.entries(wasm).map(([codec, size]) => [codec, kB(size.rust), kB(size.rustGzip), kB(size.c)]),
)}

<!-- benchmark.ts sha256: ${createHash("sha256").update(source).digest("hex")} -->
`;

  if (quick) {
    console.log(report);
    return;
  }
  await writeFile(join(root, "src", "lib", "benchmark.ts"), source);
  await writeFile(join(root, "docs", "BENCHMARKS.md"), report);
}
