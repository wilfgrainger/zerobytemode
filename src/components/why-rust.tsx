import { WHY_RUST } from "./why-rust-data";

const BENCHMARK_COLUMNS = ["Corpus", "Codec", "Bytes", "Ratio", "PSNR", "SSIM", "Median time"];

/** The engine sheet: what the Rust engine does, what each codec is written in, what was measured. */
export function WhyRust({ usedEngines }: { usedEngines: ReadonlySet<string> }) {
  const { facts, codecs, benchmark } = WHY_RUST;

  return (
    <section aria-labelledby="why-rust-title" className="border-t-2 border-ink py-8 lg:py-10">
      <div className="grid gap-x-6 gap-y-6 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <h2 id="why-rust-title" className="text-[24px] font-semibold leading-8 tracking-[-0.015em]">
            Why Rust
          </h2>
          <ul className="mt-3 grid max-w-[62ch] gap-3 text-[16px] leading-6">
            {facts.map((fact) => (
              <li key={fact}>{fact}</li>
            ))}
          </ul>
        </div>

        <table className="h-fit w-full border-collapse text-left text-[14px] leading-5 lg:col-span-5">
          <caption className="pb-2 text-left text-[16px] font-semibold">Codecs in this build</caption>
          <thead>
            <tr className="border-b border-ink">
              <th scope="col" className="py-2 pr-3 font-semibold">Codec</th>
              <th scope="col" className="py-2 pr-3 font-semibold">Written in</th>
              <th scope="col" className="py-2 font-semibold">Job</th>
            </tr>
          </thead>
          <tbody>
            {codecs.map((row) => {
              const used = row.engineIds.some((id) => usedEngines.has(id));
              return (
                <tr key={row.codec} className="border-b border-ink/15">
                  <th scope="row" className="py-2 pr-3 font-normal">
                    {row.codec}
                    {used && <span className="block text-[13px] font-semibold text-register">Used on your files</span>}
                  </th>
                  <td className="py-2 pr-3">{row.language === "Browser" ? "Your browser" : row.language}</td>
                  <td className="py-2">{row.job}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="mt-8">
        <h3 className="text-[16px] font-semibold">Benchmark</h3>
        {benchmark.length ? (
          <div className="mt-2 overflow-x-auto" tabIndex={0} role="group" aria-label="Benchmark table">
            <table className="w-full min-w-[40rem] border-collapse text-left text-[14px] leading-5">
              <thead>
                <tr className="border-b border-ink">
                  {BENCHMARK_COLUMNS.map((column) => (
                    <th key={column} scope="col" className="py-2 pr-3 font-semibold">{column}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="edge">
                {benchmark.map((row) => (
                  <tr key={`${row.corpus}-${row.codec}`} className="border-b border-ink/15">
                    <td className="py-2 pr-3">{row.corpus}</td>
                    <th scope="row" className="py-2 pr-3 font-normal">{row.codec}</th>
                    <td className="py-2 pr-3">{row.bytes.toLocaleString("en-GB")}</td>
                    <td className="py-2 pr-3">{row.ratio.toFixed(2)}</td>
                    <td className="py-2 pr-3">{row.psnr.toFixed(1)} dB</td>
                    <td className="py-2 pr-3">{row.ssim?.toFixed(3) ?? "not measured"}</td>
                    <td className="py-2 pr-3">{row.milliseconds} ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="mt-2 max-w-[62ch] border-b border-ink/15 pb-3 text-[14px] leading-5 text-muted">
            No measured results are published yet. When they are, this table will name the image
            set and give bytes, ratio, PSNR, SSIM and encode time for each codec.
          </p>
        )}
      </div>
    </section>
  );
}
