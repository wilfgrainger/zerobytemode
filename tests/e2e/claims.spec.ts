/**
 * What "Why Rust" and docs/BENCHMARKS.md may claim. A time is only a claim when both encoders
 * did the same work, and a download size is the size that is downloaded: compressed.
 */
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import type { Locator, Page } from "@playwright/test";
import { BENCHMARK } from "../../src/lib/benchmark";
import { expect, openApp, test } from "./support/app";

const format = (id: (typeof BENCHMARK.formats)[number]["id"]) => BENCHMARK.formats.find((row) => row.id === id)!;
const caveat = (id: "jpeg" | "pngLossless") => (format(id) as { unequalWork?: string | null }).unequalWork ?? "";

const region = (page: Page) => page.getByRole("region", { name: "Why Rust" });
/** The frames of film above the table. */
const headlines = (page: Page) => region(page).getByRole("listitem").filter({ has: page.getByRole("heading", { level: 3 }) });
/** One format's rows: its figures and the note under them. */
const formatRows = (page: Page, name: string): Locator =>
  region(page)
    .locator("tbody")
    .filter({ has: page.getByRole("rowheader", { name, exact: true }) });

test.describe("benchmark claims", () => {
  test("no headline is a speed multiple from unequal work", async ({ page }) => {
    await openApp(page);
    const titles = await headlines(page).getByRole("heading", { level: 3 }).allInnerTexts();
    expect(titles.length).toBeGreaterThan(0);
    for (const title of titles) {
      expect(title.replace(/\s+/g, " ")).not.toMatch(/(faster|slower) (JPEG|lossless PNG)/i);
    }
  });

  test("wherever a JPEG time is shown, it says the work differs and names the chroma sampling", async ({ page }) => {
    const sentence = caveat("jpeg");
    expect(sentence).toMatch(/fixed scan script/);
    expect(sentence).toMatch(/MozJPEG searches for the best/);
    expect(sentence).toMatch(/same chroma subsampling.*4:2:2 at quality 82/);

    await openApp(page);
    // No headline shows a JPEG time at all.
    for (const text of await headlines(page).allInnerTexts()) {
      if (/JPEG/.test(text)) expect(text).not.toMatch(/\d\s*(ms|s)\b/);
    }
    await expect(formatRows(page, "JPEG")).toContainText(sentence);
    await region(page).locator("summary").click();
    await expect(region(page).locator("details")).toContainText(sentence);
  });

  test("times that are not like for like win no ring, and carry their caveat", async ({ page }) => {
    await openApp(page);
    for (const [id, name] of [
      ["jpeg", "JPEG"],
      ["pngLossless", "PNG lossless"],
    ] as const) {
      expect(caveat(id), name).toMatch(/^Not equal work: /);
      const rows = formatRows(page, name);
      await expect(rows).toContainText(caveat(id));
      const time = rows.getByRole("row").first().getByRole("cell").nth(1);
      await expect(time).toContainText(`Rust ${format(id).rustMs} ms`);
      await expect(time).not.toContainText("(winner)");
    }
  });

  test("AVIF times at different speed settings win no ring", async ({ page }) => {
    const speed = (name: string) => /speed (\d+)/.exec(name)![1];
    const avif = format("avif");
    expect(speed(avif.rust)).not.toBe(speed(avif.baseline));

    await openApp(page);
    const rows = formatRows(page, "AVIF");
    await expect(rows).toContainText(`Rust runs at speed ${speed(avif.rust)} and C ran at speed ${speed(avif.baseline)}`);
    const time = rows.getByRole("row").first().getByRole("cell").nth(1);
    await expect(time).toContainText(`Rust ${avif.rustMs} ms`);
    await expect(time).not.toContainText("(winner)");
  });

  test("the written report states the same caveats beside its times", { annotation: { type: "no-page" } }, () => {
    const report = readFileSync("docs/BENCHMARKS.md", "utf8");
    for (const id of ["jpeg", "pngLossless"] as const) {
      expect(caveat(id)).not.toBe("");
      // Under the summary table and again under the table of every codec's time.
      expect(report.split(caveat(id)).length - 1, id).toBeGreaterThanOrEqual(2);
    }
    expect(report).not.toContain("filters with every strategy");
  });

  test("module sizes are compared as they are downloaded, compressed, losses included", async ({ page }) => {
    const sizes = BENCHMARK.wasmBytes as Record<string, { gzip: number; replacedGzip?: number }>;
    // The C side is measured from the module that was replaced, not typed in.
    const measured = gzipSync(readFileSync("node_modules/@jsquash/avif/codec/enc/avif_enc.wasm"), { level: 9 }).length;
    expect(Math.abs((sizes.avif.replacedGzip ?? 0) / measured - 1)).toBeLessThan(0.02);

    await openApp(page);
    const card = headlines(page).filter({ hasText: "AVIF encoder" });
    await expect(card).toContainText("gzip-compressed");
    await expect(card).not.toContainText("uncompressed");
    const megabytes = (bytes: number) => `${(bytes / 1e6).toFixed(2)} MB`;
    await expect(card).toContainText(`Rust ${megabytes(sizes.avif.gzip)}`);
    await expect(card).toContainText(megabytes(sizes.avif.replacedGzip!));
    for (const [id, name] of [["jpeg", "JPEG"], ["webp", "WebP"], ["png", "PNG"]] as const) {
      const percent = Math.round((sizes[id].gzip / sizes[id].replacedGzip! - 1) * 100);
      if (percent > 0) await expect(card).toContainText(new RegExp(`${name} module( is)? ${percent}% larger`));
    }
  });
});
