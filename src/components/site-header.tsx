import { BrandMark } from "./brand-mark";
import { CodeIcon } from "./icons";

export function SiteHeader() {
  return (
    <header className="flex h-14 items-center justify-between gap-3">
      <a href="#compressor" className="flex min-h-11 items-center gap-2.5 rounded-[4px] pr-2">
        <BrandMark />
        <span className="text-[17px] font-semibold tracking-[-0.01em]">ZeroByteMode</span>
      </a>
      <a
        href="https://github.com/wilfgrainger/zerobytemode"
        target="_blank"
        rel="noreferrer"
        className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-full border border-ink/35 text-[13px] font-semibold hover:border-ink sm:px-4"
      >
        <CodeIcon className="h-[18px] w-[18px]" />
        <span className="sr-only sm:not-sr-only">View source</span>
      </a>
    </header>
  );
}
