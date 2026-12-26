/**
 * Journey 3: every Format with every Engine, for a PNG and a JPEG. The saved bytes are checked
 * by magic number and decoded, and each frame is held to what the worker said it did.
 */
import {
  bytesOut,
  choose,
  compress,
  decode,
  downloadOf,
  expect,
  frame,
  openApp,
  setOptions,
  spyOnWorker,
  test,
  workerReplies,
} from "./support/app";
import { jpeg, magicType, photo, png, type ImageType } from "./support/images";

const FORMATS = ["auto", "image/jpeg", "image/png", "image/webp", "image/avif"] as const;
type Format = (typeof FORMATS)[number];

const EXTENSION: Record<ImageType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/avif": "avif",
};

/** What the frame must print for each `engineUsed` the worker can report here. */
const LABEL: Record<string, string> = {
  rust: "ZeroByte Rust engine",
  "rust-lossless": "ZeroByte Rust engine (lossless)",
  oxipng: "Rust lossless PNG",
  mozjpeg: "MozJPEG (Rust port)",
  webp: "libwebp (Rust port)",
  avif: "ravif (Rust)",
  "avif-fallback": "ravif fallback (Rust)",
  browser: "browser native",
};

const PNG_ENGINES = ["rust", "rust-lossless", "oxipng"];

interface Combination {
  engine: "autopilot" | "browser" | "rust" | "mozjpeg" | "oxipng" | "webp" | "avif";
  format: Format;
  /** `engineUsed` the worker may report for an output of this type. */
  expected: (output: ImageType) => string[];
}

const autopilot = (output: ImageType) =>
  ({ "image/png": PNG_ENGINES, "image/jpeg": ["mozjpeg"], "image/webp": ["webp"], "image/avif": ["avif"] })[output];
// Chromium, the only engine that runs this half of the matrix, cannot write AVIF itself.
const native = (output: ImageType) => (output === "image/avif" ? ["avif-fallback"] : ["browser"]);

const autopilotCombinations: Combination[] = FORMATS.map((format) => ({ engine: "autopilot", format, expected: autopilot }));
const otherCombinations: Combination[] = [
  ...FORMATS.map((format): Combination => ({ engine: "browser", format, expected: native })),
  { engine: "rust", format: "image/png", expected: () => ["rust"] },
  { engine: "mozjpeg", format: "image/jpeg", expected: () => ["mozjpeg"] },
  { engine: "oxipng", format: "image/png", expected: () => ["oxipng"] },
  { engine: "webp", format: "image/webp", expected: () => ["webp"] },
  { engine: "avif", format: "image/avif", expected: () => ["avif"] },
];

const WIDTH = 240;
const HEIGHT = 180;

function matrix(combinations: Combination[]) {
  for (const { engine, format, expected } of combinations) {
    test(`J3: engine ${engine}, format ${format.replace("image/", "")}`, async ({ page, browserName }) => {
      await spyOnWorker(page);
      await openApp(page);
      const fixed = ["rust", "mozjpeg", "oxipng", "webp", "avif"].includes(engine);
      // A fixed-format engine brings its format with it.
      await setOptions(page, fixed ? { engine } : { engine, format });
      await expect(page.getByRole("combobox", { name: "Format" })).toHaveValue(format);
      await expect(page.getByRole("combobox", { name: "Engine" })).toHaveValue(engine);

      const files = [
        png("graph.png", photo(WIDTH, HEIGHT, 3)),
        await jpeg("snap.jpg", photo(WIDTH, HEIGHT, 4), 100),
      ];
      await choose(page, files);
      await compress(page);

      for (const file of files) {
        const item = frame(page, file.name);
        await expect(item).toHaveAttribute("data-status", "done");
        const output = format === "auto" ? (file.mimeType as ImageType) : format;
        const replies = (await workerReplies(page)).filter((reply) => reply.name === file.name);
        expect(replies).toHaveLength(1);
        const [reply] = replies;
        expect(reply.success, reply.error).toBe(true);
        expect(expected(output), file.name).toContain(reply.engineUsed);

        await expect(item).toHaveAttribute("data-engine", reply.engineUsed!);
        await expect(item.locator("[data-engine-label]")).toHaveText(LABEL[reply.engineUsed!]);

        const saved = await downloadOf(page, item);
        expect(saved.name).toBe(`${file.name.split(".")[0]}.${EXTENSION[output]}`);
        expect(magicType(saved.bytes), saved.name).toBe(output);
        expect(reply.type).toBe(output);
        expect(saved.bytes.length).toBe(reply.size);
        expect(saved.bytes.length).toBe(await bytesOut(item));
        const size = await decode(page, saved.bytes, output);
        // Not every browser build can decode AVIF; Chromium can, and must.
        if (size || output !== "image/avif" || browserName === "chromium") {
          expect(size, saved.name).toEqual({ width: WIDTH, height: HEIGHT });
        }

        // The ring marks the engine that produced the file; a kept original has none.
        const ring = item.locator("[data-grease-ring]");
        await expect(ring).toHaveCount((await item.getAttribute("data-engine")) === "original-retained" ? 0 : 1);
        // "Winner" is for a comparison won: Auto-pilot PNG that came out smaller.
        const winner = engine === "autopilot" && output === "image/png" && saved.bytes.length < file.buffer.length;
        if (winner) {
          await expect(item).toHaveAttribute("data-winner", "true");
          await expect(item).toContainText(
            /Rust (palette|exact) [\d.]+ (B|KB|MB) vs Rust lossless PNG [\d.]+ (B|KB|MB), kept (the palette|lossless)/,
          );
        } else {
          await expect(item).not.toHaveAttribute("data-winner");
        }
      }
    });
  }
}

test.describe("J3 every format through Auto-pilot", { tag: "@core" }, () => matrix(autopilotCombinations));

test.describe("J3 every named engine", () => {
  matrix(otherCombinations);

  test("J3: the engine list is complete and a fixed engine holds its format", async ({ page }) => {
    await openApp(page);
    const format = page.getByRole("combobox", { name: "Format" });
    const engine = page.getByRole("combobox", { name: "Engine" });
    await expect(format.locator("option")).toHaveText(["Auto", "JPEG", "PNG", "WebP", "AVIF"]);
    await expect(engine.locator("option")).toHaveText([
      "Auto-pilot",
      "ZeroByte Rust engine",
      "MozJPEG (Rust port)",
      "Lossless PNG (Rust)",
      "libwebp (Rust port)",
      "ravif AVIF (Rust)",
      "Browser native",
    ]);
    for (const [name, type] of [
      ["rust", "image/png"],
      ["mozjpeg", "image/jpeg"],
      ["oxipng", "image/png"],
      ["webp", "image/webp"],
      ["avif", "image/avif"],
    ]) {
      await engine.selectOption(name);
      await expect(format).toHaveValue(type);
      // Asking for another format releases the engine instead of producing the wrong one.
      await format.selectOption("auto");
      await expect(engine).toHaveValue("autopilot");
    }
  });
});
