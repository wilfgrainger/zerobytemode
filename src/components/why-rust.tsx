import { ReactNode } from "react";
import { BENCHMARK, BENCHMARK_ROWS, BenchmarkRow } from "../lib/benchmark";
import { CODECS, engineLineage } from "../lib/codecs";
import { RUST_ENGINE_FACTS } from "../lib/rust-engine";
import { GreaseRing } from "./grease-ring";
import { ChevronIcon } from "./icons";

const REPORT_URL = "https://github.com/wilfgrainger/zerobytemode/blob/main/docs/BENCHMARKS.md";

type Format = (typeof BENCHMARK.formats)[number];
type Winner = "Rust" | "baseline" | null;

function measured<Id extends Format["id"]>(id: Id) {
  return BENCHMARK.formats.find((row): row is Extract<Format, { id: Id }> => row.id === id)!;
}

const jpeg = measured("jpeg");
const webp = measured("webp");
const avif = measured("avif");
const png = measured("pngLossless");
const webpLossless = measured("webpLossless");
const palette = BENCHMARK.palettePng;

/** "3% larger", from the Rust encoder's size over the baseline's. */
function sizeWords(ratio: number) {
  const percent = Math.round(Math.abs(ratio - 1) * 100);
  if (percent === 0) return "Same size";
  return `${percent}% ${ratio < 1 ? "smaller" : "larger"}`;
}

/** Times within about 15% of each other are a tie. */
function faster(rustMs: number, baselineMs: number): Winner {
  if (rustMs / baselineMs > 1.15) return "baseline";
  return rustMs / baselineMs < 0.87 ? "Rust" : null;
}

/** Rust against C as a multiple, to one decimal, rounded so that neither direction flatters Rust. */
function versus(rust: number, c: number, [better, worse]: [string, string]) {
  const wins = rust < c;
  const multiple = wins ? Math.floor((c / rust) * 10) / 10 : Math.ceil((rust / c) * 10) / 10;
  return { figure: `${multiple.toFixed(1)}×`, word: wins ? better : worse, winner: (wins ? "Rust" : "baseline") as Winner };
}

/** Two times in one unit, so they compare at a glance. */
function timePair(rustMs: number, cMs: number): [string, string] {
  const say = (ms: number) => (Math.max(rustMs, cMs) >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${ms} ms`);
  return [say(rustMs), say(cMs)];
}

const megabytes = (bytes: number) => `${(bytes / 1e6).toFixed(2)} MB`;
const baselineName = (row: Format) => row.baseline.split(" (")[0].replace(/ \d+$/, "");
const speedSetting = (name: string) => /speed (\d+)/.exec(name)?.[1];

const measuredOn = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" }).format(
  new Date(BENCHMARK.measuredOn),
);

/** A figure, circled in grease pencil when it won. */
function Ringed({ won, children }: { won: boolean; children: ReactNode }) {
  return (
    <span className="relative inline-block whitespace-nowrap">
      {won && <GreaseRing />}
      <span className="relative">{children}</span>
      {won && <span className="sr-only"> (winner)</span>}
    </span>
  );
}

/** A display-size figure. Doto's full stop reads as a plus this large, so one square dot is drawn. */
function BigFigure({ value }: { value: string }) {
  const [whole, rest] = value.split(".");
  return (
    <>
      <span className="sr-only">{value}</span>
      <span aria-hidden="true">
        {whole}
        <span className="mx-[0.07em] inline-block h-[0.11em] w-[0.11em] bg-current" />
        {rest}
      </span>
    </>
  );
}

function headline() {
  const [pngRust, pngC] = timePair(png.large.rustMs, png.large.baselineMs);
  const [jpegRust, jpegC] = timePair(jpeg.large.rustMs, jpeg.large.baselineMs);
  const [webpRust, webpC] = timePair(webp.large.rustMs, webp.large.baselineMs);
  const jpegLarger = jpeg.byQuality.filter((at) => Math.round((at.sizeRatio - 1) * 100) > 0);
  const large = `on a ${BENCHMARK.largeImage} composite of photographs`;
  const { avif: avifModule, webp: webpModule } = BENCHMARK.wasmBytes;

  return [
    {
      ...versus(png.large.rustMs, png.large.baselineMs, ["faster", "slower"]),
      what: "lossless PNG",
      basis: large,
      rust: pngRust,
      c: pngC,
      cName: baselineName(png),
      note: `On large images it tries fewer filter strategies than OxiPNG. Its files are ${sizeWords(png.sizeRatio)} on photographs and ${sizeWords(png.graphic.sizeRatio)} on a synthetic screenshot.`,
    },
    {
      ...versus(jpeg.large.rustMs, jpeg.large.baselineMs, ["faster", "slower"]),
      what: "JPEG",
      basis: large,
      rust: jpegRust,
      c: jpegC,
      cName: baselineName(jpeg),
      note: `Files average ${sizeWords(jpeg.sizeRatio)} at the same quality score${
        jpegLarger.length
          ? `, but are ${sizeWords(Math.max(...jpegLarger.map((at) => at.sizeRatio)))} at quality ${Math.max(...jpegLarger.map((at) => at.quality))} and below`
          : ""
      }.`,
    },
    {
      ...versus(avifModule.raw, avifModule.replacedRaw, ["smaller", "larger"]),
      what: "AVIF encoder",
      basis: "to download, uncompressed",
      rust: megabytes(avifModule.raw),
      c: megabytes(avifModule.replacedRaw),
      cName: baselineName(avif),
      note: `But the WebP module is ${sizeWords(webpModule.raw / webpModule.replacedRaw)} than the C one.`,
    },
    {
      ...versus(webp.large.rustMs, webp.large.baselineMs, ["faster", "slower"]),
      what: "lossy WebP",
      basis: large,
      rust: webpRust,
      c: webpC,
      cName: baselineName(webp),
      note: `Here the C codec still wins, at the same file size. Lossless WebP is ${
        versus(webpLossless.graphic.rustMs, webpLossless.graphic.baselineMs, ["faster", "slower"]).figure
      } slower on a synthetic screenshot.`,
    },
  ];
}

/** The measured wins, and the clearest loss, as four frames of film. */
function Headline() {
  return (
    <div className="contact-sheet mt-5">
      <p className="edge px-3 pt-2 text-[15px] leading-5 text-safelight">Rust against C-based codecs, in Chromium</p>
      <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
        {headline().map((frame) => (
          <li key={frame.what} className="flex flex-col">
            <div className="sprockets mt-1" aria-hidden="true" />
            <div className="flex flex-1 flex-col px-4 pb-3 pt-3">
              <h3>
                <span
                  className={`edge block text-[64px] leading-[64px] ${frame.winner === "Rust" ? "text-safelight" : "text-film-muted"}`}
                >
                  <BigFigure value={frame.figure} />
                </span>{" "}
                <span className="mt-2 block text-[20px] font-semibold leading-[26px]">
                  {frame.word} {frame.what}
                </span>
              </h3>
              <p className="text-[14px] leading-5 text-film-muted">{frame.basis}</p>
              <p className="edge mt-5 flex flex-wrap items-center gap-x-8 gap-y-3 pl-3 text-[17px] leading-6">
                <Ringed won={frame.winner === "Rust"}>Rust {frame.rust}</Ringed>
                <Ringed won={frame.winner === "baseline"}>
                  {frame.cName} {frame.c}
                </Ringed>
              </p>
              <p className="mt-5 text-[14px] leading-5 text-film-muted">{frame.note}</p>
            </div>
          </li>
        ))}
      </ul>
      <div className="sprockets" aria-hidden="true" />
    </div>
  );
}

/** The downside, or the detail, that belongs under one format's row. */
function rowNote(row: Format): string | null {
  switch (row.id) {
    case "jpeg":
      return null;
    case "webp": {
      const [rust, c] = timePair(webp.large.rustMs, webp.large.baselineMs);
      return `On a ${BENCHMARK.largeImage} composite: Rust ${rust}, ${baselineName(row)} ${c}.`;
    }
    case "avif": {
      const at50 = avif.byQuality.find((at) => at.quality === 50)!;
      return `At quality ${at50.quality} the Rust files are ${sizeWords(at50.sizeRatio)}. Rust runs at speed ${speedSetting(avif.rust)} against C's speed ${speedSetting(avif.baseline)}.`;
    }
    case "pngLossless": {
      const speed = versus(png.graphic.rustMs, png.graphic.baselineMs, ["faster", "slower"]);
      return `OxiPNG is Rust around a C compressor, libdeflate. On a synthetic screenshot the files are ${sizeWords(png.graphic.sizeRatio)} and encoding is ${speed.figure} ${speed.word}.`;
    }
    case "webpLossless": {
      const speed = versus(webpLossless.graphic.rustMs, webpLossless.graphic.baselineMs, ["faster", "slower"]);
      return `On a synthetic screenshot: ${sizeWords(webpLossless.graphic.sizeRatio).toLowerCase()}, and ${speed.figure} ${speed.word}.`;
    }
  }
}

/** Format by format, wins and losses alike. */
function Comparison() {
  return (
    <div className="contact-sheet">
      <div className="sprockets" aria-hidden="true" />
      <table className="w-full table-fixed border-collapse text-left">
        <caption className="px-3 pb-3 pt-3 text-left">
          <span className="block text-[18px] font-semibold leading-6">Format by format</span>
          <span className="mt-1 block text-[13px] leading-[18px] text-film-muted">
            {BENCHMARK.corpus}. Lossy sizes average five quality settings at the same quality score (SSIMULACRA2). Times are per
            768×512 photograph. A red ring marks a smaller Rust file, or the faster encoder.
          </span>
        </caption>
        <thead>
          <tr className="border-b border-lightbox/40 text-[13px] leading-[18px] text-film-muted">
            <th scope="col" className="w-[25%] py-2 pl-3 font-semibold sm:w-[29%]">Format</th>
            <th scope="col" className="w-[33%] py-2 pl-2 font-semibold sm:w-[30%] sm:pl-3">Rust file size</th>
            <th scope="col" className="w-[42%] py-2 pl-2 font-semibold sm:w-[41%] sm:pl-3">Encode time</th>
          </tr>
        </thead>
        {BENCHMARK.formats.map((row) => {
          const note = rowNote(row);
          const winner = faster(row.rustMs, row.baselineMs);
          const size = sizeWords(row.sizeRatio);
          return (
            <tbody key={row.id} className="border-b border-lightbox/25">
              <tr className="align-top">
                <th scope="row" className="py-3 pl-3 pr-1 text-[15px] font-semibold leading-5">
                  {row.format.replace(/[()]/g, "")}
                </th>
                <td className="edge py-3 pl-2 text-[14px] leading-5 text-safelight sm:pl-3 sm:text-[15px]">
                  <Ringed won={size.endsWith("smaller")}>{size}</Ringed>
                </td>
                <td className="edge py-3 pl-2 text-[14px] leading-5 text-safelight sm:pl-3 sm:text-[15px]">
                  <span className="flex flex-col items-start gap-3 sm:flex-row sm:flex-wrap sm:gap-x-8">
                    <Ringed won={winner === "Rust"}>Rust {row.rustMs} ms</Ringed>
                    <Ringed won={winner === "baseline"}>
                      {baselineName(row)} {row.baselineMs} ms
                    </Ringed>
                  </span>
                </td>
              </tr>
              {note && (
                <tr>
                  <td colSpan={3} className="px-3 pb-3 text-[13px] leading-[18px] text-film-muted">
                    {note}
                  </td>
                </tr>
              )}
            </tbody>
          );
        })}
      </table>
      <p className="px-3 py-3 text-[13px] leading-[18px] text-film-muted">
        The palette PNG had no C codec to beat. At quality {palette.quality} its files are{" "}
        {Math.round((palette.bytes / palette.losslessBytes) * 100)}% of the lossless size, and{" "}
        {Math.round((1 - palette.bytes / palette.previousBytes) * 100)}% smaller than the quantiser before it at a
        higher quality score ({palette.ssimulacra2} against {palette.previousSsimulacra2}).
      </p>
      <div className="sprockets" aria-hidden="true" />
    </div>
  );
}

const RESULT_COLUMNS: ReadonlyArray<{ label: string; value: (row: BenchmarkRow) => string }> = [
  { label: "Format", value: (row) => row.format },
  { label: "Bytes", value: (row) => row.bytes.toLocaleString("en-GB") },
  { label: "SSIMULACRA2", value: (row) => row.ssimulacra2.toFixed(1) },
  { label: "PSNR", value: (row) => (row.psnr === null ? "exact" : `${row.psnr.toFixed(1)} dB`) },
  { label: "In browser", value: (row) => `${row.browserMs} ms` },
  { label: "Native", value: (row) => (row.nativeMs === null ? "not measured" : `${row.nativeMs} ms`) },
];

const corpora = [...new Set(BENCHMARK_ROWS.map((row) => row.corpus))];

/** Every measured row. A table from 640px; below that each row stacks, so no column is off screen. */
function FullResults() {
  return (
    <details className="group mt-6">
      <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-1.5 rounded-full border border-ink/40 px-4 text-[14px] font-semibold">
        Full benchmark results
        <ChevronIcon className="h-4 w-4 group-open:rotate-180" />
      </summary>
      <div className="mt-3 overflow-x-auto" tabIndex={0} role="group" aria-label="Benchmark table">
        <table className="block w-full border-collapse text-left text-[14px] leading-5 sm:table sm:min-w-[44rem] sm:whitespace-nowrap">
          <thead className="hidden sm:table-header-group">
            <tr className="border-b border-ink">
              <th scope="col" className="sticky left-0 bg-lightbox py-2 pr-3 font-semibold">Encoder</th>
              {RESULT_COLUMNS.map((column) => (
                <th key={column.label} scope="col" className="py-2 pr-3 font-semibold">{column.label}</th>
              ))}
            </tr>
          </thead>
          {corpora.map((name) => (
            <tbody key={name} className="block sm:table-row-group">
              <tr className="block border-b border-ink sm:table-row sm:border-ink/15">
                <th scope="rowgroup" colSpan={RESULT_COLUMNS.length + 1} className="block pb-1 pt-4 font-semibold sm:table-cell sm:pt-3">
                  {name}
                </th>
              </tr>
              {BENCHMARK_ROWS.filter((row) => row.corpus === name).map((row) => (
                <tr
                  key={`${row.format}-${row.codec}`}
                  className="grid grid-cols-3 gap-x-3 gap-y-2 border-b border-ink/15 py-3 sm:table-row sm:py-0"
                >
                  <th scope="row" className="col-span-3 bg-lightbox font-semibold sm:sticky sm:left-0 sm:py-2 sm:pr-3 sm:font-normal">
                    {row.codec}
                    {!row.shipped && <span className="ml-2 text-[13px] font-normal text-muted sm:ml-0 sm:block">replaced</span>}
                  </th>
                  {RESULT_COLUMNS.map((column) => (
                    <td key={column.label} className="min-w-0 sm:py-2 sm:pr-3">
                      <span className="block text-[13px] leading-[18px] text-muted sm:hidden">{column.label}</span>
                      {column.value(row)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
      <p className="mt-3 max-w-[80ch] text-[13px] leading-[18px] text-muted">
        Measured {measuredOn}: {BENCHMARK.environment}. Sizes are per image at app quality 82, or lossless. The{" "}
        {BENCHMARK.largeImage} times are one encode of a composite of the photographs.
      </p>
      <a
        href={REPORT_URL}
        target="_blank"
        rel="noreferrer"
        className="inline-flex min-h-11 items-center text-[14px] font-semibold text-register underline underline-offset-4"
      >
        Method and every table
      </a>
    </details>
  );
}

/** The engine sheet: what was measured against what, including where Rust loses. */
export function WhyRust({ usedEngines }: { usedEngines: ReadonlySet<string> }) {
  const browserMadeSome = [...usedEngines].some((id) => engineLineage(id) === "Browser");

  return (
    <section aria-labelledby="why-rust-title" className="border-t-2 border-ink py-8 lg:py-10">
      <h2
        id="why-rust-title"
        className="text-[40px] font-semibold leading-[44px] tracking-[-0.025em] lg:text-[56px] lg:leading-[60px]"
      >
        Why Rust
      </h2>
      <p className="mt-2 max-w-[62ch] text-pretty text-[16px] leading-6 text-muted">
        The Rust encoders in this tab, measured against codecs built on C. Where those are still ahead, it says so.
      </p>

      <Headline />

      <div className="mt-6 grid gap-x-6 gap-y-8 lg:grid-cols-12 lg:items-start">
        <div className="min-w-0 lg:col-span-7">
          <Comparison />
        </div>

        <div className="min-w-0 lg:col-span-5">
          <ul className="grid max-w-[62ch] gap-3 text-[16px] leading-6">
            {RUST_ENGINE_FACTS.slice(0, 3).map((fact) => (
              <li key={fact}>{fact}</li>
            ))}
          </ul>

          <h3 className="mt-6 text-[16px] font-semibold">Codecs in this build</h3>
          <ul className="card mt-2 px-3">
            {CODECS.map((codec) => {
              const used = codec.engineIds.some((id) => usedEngines.has(id));
              return (
                <li key={codec.id} className="border-b border-ink/15 py-2.5 text-[14px] leading-5 last:border-b-0">
                  <p className="flex flex-wrap justify-between gap-x-3">
                    <span className="font-semibold">{codec.name}</span>
                    <span>{codec.job}</span>
                  </p>
                  <p className="text-[13px] text-muted">
                    {codec.crate === codec.name ? "Version" : codec.crate} {codec.version},{" "}
                    <span className="whitespace-nowrap">{codec.licence}</span>
                  </p>
                  {used && <p className="text-[13px] font-semibold text-register">Used on your files</p>}
                </li>
              );
            })}
          </ul>
          <p className="mt-3 text-[14px] leading-5 text-muted">
            Your browser&apos;s own encoders are used only if you pick Browser native or a Rust encoder cannot run.
            {browserMadeSome && " Some of your files were made by them."}
          </p>
        </div>
      </div>

      <FullResults />
    </section>
  );
}
