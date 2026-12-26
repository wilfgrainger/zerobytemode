import { BENCHMARK, BENCHMARK_ROWS } from "../lib/benchmark";
import { CODECS, engineLineage } from "../lib/codecs";
import { RUST_ENGINE_FACTS } from "../lib/rust-engine";
import { ChevronIcon } from "./icons";

const REPORT_URL = "https://github.com/wilfgrainger/zerobytemode/blob/main/docs/BENCHMARKS.md";

/** "3% larger", from the Rust encoder's size over the C codec's. */
function sizeWords(ratio: number) {
  const percent = Math.round(Math.abs(ratio - 1) * 100);
  if (percent === 0) return "Same size";
  return `${percent}% ${ratio < 1 ? "smaller" : "larger"}`;
}

/** From the worst measured Rust time over C time. Rounded against Rust in both directions. */
function speedWords(ratio: number) {
  if (ratio > 1.15) return `Up to ${(Math.ceil(ratio * 10) / 10).toFixed(1)}× slower`;
  if (ratio < 0.87) return `At least ${(Math.floor(10 / ratio) / 10).toFixed(1)}× faster`;
  return "About the same";
}

/** What the screenshot-like image showed where it differs from the photographs. */
function graphicNotes(row: (typeof BENCHMARK.formats)[number]) {
  if (!("graphic" in row)) return { size: null, speed: null };
  const { sizeRatio, rustMs, baselineMs } = row.graphic;
  const time = rustMs / baselineMs;
  const photo = row.rustMs / row.baselineMs;
  return {
    size: sizeWords(sizeRatio) === sizeWords(row.sizeRatio) ? null : `${sizeWords(sizeRatio)} on screenshot-like images`,
    speed:
      time > 1
        ? `On screenshot-like images; ${photo.toFixed(1)}× slower on photographs`
        : `${(1 / time).toFixed(0)}× faster on screenshot-like images`,
  };
}

const measuredOn = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" }).format(
  new Date(BENCHMARK.measuredOn),
);

const corpora = [...new Set(BENCHMARK_ROWS.map((row) => row.corpus))];

const palette = BENCHMARK.palettePng;

const RESULT_COLUMNS = ["Format", "Bytes", "SSIMULACRA2", "PSNR", "In browser", "Native"];

/** The engine sheet: what was measured against what, including where Rust loses. */
export function WhyRust({ usedEngines }: { usedEngines: ReadonlySet<string> }) {
  const browserMadeSome = [...usedEngines].some((id) => engineLineage(id) === "Browser");

  return (
    <section aria-labelledby="why-rust-title" className="border-t-2 border-ink py-8 lg:py-10">
      <div className="grid gap-x-6 gap-y-8 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-7">
          <h2 id="why-rust-title" className="text-[24px] font-semibold leading-8 tracking-[-0.015em]">
            Why Rust
          </h2>
          <ul className="mt-3 grid max-w-[62ch] gap-3 text-[16px] leading-6">
            {RUST_ENGINE_FACTS.slice(0, 3).map((fact) => (
              <li key={fact}>{fact}</li>
            ))}
          </ul>

          <table className="mt-6 w-full border-collapse text-left text-[14px] leading-5">
            <caption className="pb-2 text-left">
              <span className="block text-[16px] font-semibold">Against the C codecs they replaced</span>
              <span className="block max-w-[62ch] text-muted">
                Lossy sizes are compared at the same quality score (SSIMULACRA2). {BENCHMARK.corpus}, encoded in
                Chromium.
              </span>
            </caption>
            <thead>
              <tr className="border-b border-ink">
                <th scope="col" className="py-2 pr-2 font-semibold">Format</th>
                <th scope="col" className="py-2 pr-2 font-semibold">File size</th>
                <th scope="col" className="py-2 font-semibold">Encode time</th>
              </tr>
            </thead>
            <tbody>
              {BENCHMARK.formats.map((row) => {
                const notes = graphicNotes(row);
                return (
                  <tr key={row.id} className="border-b border-ink/15 align-top">
                    <th scope="row" className="w-[34%] py-2 pr-2 font-normal">{row.format}</th>
                    <td className="w-[30%] py-2 pr-2">
                      <span className="font-semibold">{sizeWords(row.sizeRatio)}</span>
                      {notes.size && <span className="block text-[13px] text-muted">{notes.size}</span>}
                    </td>
                    <td className="py-2">
                      <span className="font-semibold">{speedWords(row.timeRatio)}</span>
                      {notes.speed && <span className="block text-[13px] text-muted">{notes.speed}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-3 max-w-[62ch] text-[14px] leading-5">
            The palette PNG replaced no C codec. At quality {palette.quality} its files are{" "}
            {Math.round((palette.bytes / palette.losslessBytes) * 100)}% of the lossless size, and{" "}
            {Math.round((1 - palette.bytes / palette.previousBytes) * 100)}% smaller than the quantiser before it
            at a higher quality score ({palette.ssimulacra2} against {palette.previousSsimulacra2}).
          </p>
        </div>

        <div className="min-w-0 lg:col-span-5">
          <table className="w-full border-collapse text-left text-[14px] leading-5">
            <caption className="pb-2 text-left text-[16px] font-semibold">Codecs in this build</caption>
            <thead>
              <tr className="border-b border-ink">
                <th scope="col" className="py-2 pr-3 font-semibold">Encoder</th>
                <th scope="col" className="py-2 font-semibold">Job</th>
              </tr>
            </thead>
            <tbody>
              {CODECS.map((codec) => {
                const used = codec.engineIds.some((id) => usedEngines.has(id));
                return (
                  <tr key={codec.id} className="border-b border-ink/15 align-top">
                    <th scope="row" className="py-2 pr-3 font-normal">
                      <span className="block font-semibold">{codec.name}</span>
                      <span className="block text-[13px] text-muted">
                        {codec.crate === codec.name ? "Version" : codec.crate} {codec.version},{" "}
                        <span className="whitespace-nowrap">{codec.licence}</span>
                      </span>
                      {used && <span className="block text-[13px] font-semibold text-register">Used on your files</span>}
                    </th>
                    <td className="py-2">{codec.job}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-3 text-[14px] leading-5 text-muted">
            Your browser&apos;s own encoders are used only if you pick Browser native or a Rust encoder cannot run.
            {browserMadeSome && " Some of your files were made by them."}
          </p>
        </div>
      </div>

      <details className="group mt-6">
        <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-1.5 rounded-full border border-ink/40 px-4 text-[14px] font-semibold">
          Full benchmark results
          <ChevronIcon className="h-4 w-4 group-open:rotate-180" />
        </summary>
        <div className="mt-3 overflow-x-auto" tabIndex={0} role="group" aria-label="Benchmark table">
          <table className="w-full min-w-[44rem] border-collapse whitespace-nowrap text-left text-[14px] leading-5">
            <thead>
              <tr className="border-b border-ink">
                <th scope="col" className="sticky left-0 bg-lightbox py-2 pr-3 font-semibold">Encoder</th>
                {RESULT_COLUMNS.map((column) => (
                  <th key={column} scope="col" className="py-2 pr-3 font-semibold">{column}</th>
                ))}
              </tr>
            </thead>
            {corpora.map((corpus) => (
              <tbody key={corpus}>
                <tr className="border-b border-ink/15">
                  <th scope="rowgroup" colSpan={RESULT_COLUMNS.length + 1} className="pb-1 pt-3 font-semibold">
                    {corpus}
                  </th>
                </tr>
                {BENCHMARK_ROWS.filter((row) => row.corpus === corpus).map((row) => (
                  <tr key={`${row.format}-${row.codec}`} className="border-b border-ink/15">
                    <th scope="row" className="sticky left-0 bg-lightbox py-2 pr-3 font-normal">
                      {row.codec}
                      {!row.shipped && <span className="block text-[13px] text-muted">replaced</span>}
                    </th>
                    <td className="py-2 pr-3">{row.format}</td>
                    <td className="py-2 pr-3">{row.bytes.toLocaleString("en-GB")}</td>
                    <td className="py-2 pr-3">{row.ssimulacra2.toFixed(1)}</td>
                    <td className="py-2 pr-3">{row.psnr === null ? "exact" : `${row.psnr.toFixed(1)} dB`}</td>
                    <td className="py-2 pr-3">{row.browserMs} ms</td>
                    <td className="py-2">{row.nativeMs === null ? "not measured" : `${row.nativeMs} ms`}</td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
        <p className="mt-3 max-w-[80ch] text-[13px] leading-[18px] text-muted">
          Measured {measuredOn}: {BENCHMARK.environment}. Sizes are per image at app quality 82, or lossless.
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
    </section>
  );
}
