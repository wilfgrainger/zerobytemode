import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { BENCHMARK, BENCHMARK_ROWS } from "../src/lib/benchmark";
import { CODECS, engineLineage } from "../src/lib/codecs";
import { ENGINE_CHOICES, engineLabel } from "../src/lib/compression";

/**
 * Every Rust encoder, driven through the compression worker in the browser. Each output is
 * decoded with the browser's own decoders and checked for format, size, alpha and quality.
 */

type Engine = "rust" | "oxipng" | "mozjpeg" | "webp" | "avif" | "browser";
type Type = "image/png" | "image/jpeg" | "image/webp" | "image/avif";

interface Fixture {
  width: number;
  height: number;
  /** photo: smooth tones and noise. alpha: the same with a clear hole and a soft edge. */
  kind: "photo" | "alpha";
}

interface Job {
  engine: Engine;
  type: Type;
  quality: number;
  autoPilot?: boolean;
}

interface Result {
  success: boolean;
  error?: string;
  engineUsed?: string;
  blobType?: string;
  size: number;
  inputSize: number;
  head: number[];
  width: number;
  height: number;
  /** PSNR (dB) over RGB composited on white; 99 when identical. */
  psnr: number;
  maxAlphaError: number;
  /** Fully transparent input pixels that are no longer fully transparent. */
  transparentLost: number;
  /** Pixels a viewer could tell apart: any change when opaque, over 2 levels when not. */
  visibleDifferences: number;
}

async function openWorkerPage(page: Page) {
  await page.addInitScript(() => {
    const NativeWorker = window.Worker;
    class Spy extends NativeWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        (window as unknown as { __workerUrl: string }).__workerUrl = String(url);
      }
    }
    window.Worker = Spy as typeof Worker;
  });
  await page.goto("/");
  await page.waitForFunction(() => Boolean((window as unknown as { __workerUrl?: string }).__workerUrl));
}

/** Run jobs in order on one fixture, all in the same worker. */
function run(page: Page, fixture: Fixture, jobs: Job[]): Promise<Result[]> {
  return page.evaluate(
    async ({ fixture, jobs }) => {
      const { width, height, kind } = fixture;
      // Pixels are generated directly, so they are identical on every machine.
      let seed = 0x2545f491;
      const noise = () => {
        seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
        return (seed >>> 24) % 9;
      };
      const pixels = new ImageData(width, height);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const i = (y * width + x) * 4;
          pixels.data[i] = 128 + 90 * Math.sin(x / 37) * Math.cos(y / 53) + noise();
          pixels.data[i + 1] = 110 + 70 * Math.sin((x + y) / 61) + 30 * Math.sin(y / 11) + noise();
          pixels.data[i + 2] = 140 + 80 * Math.cos(x / 23 - y / 41) + noise();
          let alpha = 255;
          if (kind === "alpha") {
            // A fully transparent left quarter, then a soft ramp, then opaque.
            if (x < width / 4) alpha = 0;
            else if (x < width / 2) alpha = Math.round((255 * (x - width / 4)) / (width / 4));
          }
          pixels.data[i + 3] = alpha;
        }
      }
      const canvas = new OffscreenCanvas(width, height);
      canvas.getContext("2d")!.putImageData(pixels, 0, 0);
      const input = await canvas.convertToBlob({ type: "image/png" });

      const decode = async (blob: Blob) => {
        const bitmap = await createImageBitmap(blob);
        const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d", {
          willReadFrequently: true,
        })!;
        context.drawImage(bitmap, 0, 0);
        const data = context.getImageData(0, 0, bitmap.width, bitmap.height);
        bitmap.close();
        return data;
      };
      const source = await decode(input);

      const url = (window as unknown as { __workerUrl: string }).__workerUrl;
      const worker = new Worker(url);
      const results: Result[] = [];
      for (const [index, job] of jobs.entries()) {
        const id = `job-${index}`;
        const reply = await new Promise<Record<string, unknown>>((resolve) => {
          const listener = (event: MessageEvent) => {
            if (event.data?.id !== id || event.data?.type === "log") return;
            worker.removeEventListener("message", listener);
            resolve(event.data);
          };
          worker.addEventListener("message", listener);
          worker.postMessage({
            file: new File([input], "fixture.png", { type: "image/png" }),
            quality: job.quality,
            type: job.type,
            id,
            engine: job.engine,
            autoPilot: job.autoPilot ?? false,
          });
        });
        const result = {
          success: Boolean(reply.success),
          error: reply.error as string | undefined,
          engineUsed: reply.engineUsed as string | undefined,
          inputSize: input.size,
        } as Result;
        results.push(result);
        const blob = reply.blob as Blob | undefined;
        if (!blob) continue;
        const output = await decode(blob);
        Object.assign(result, {
          blobType: blob.type,
          size: blob.size,
          head: Array.from(new Uint8Array(await blob.slice(0, 32).arrayBuffer())),
          width: output.width,
          height: output.height,
        });
        let squared = 0;
        let maxAlphaError = 0;
        let transparentLost = 0;
        let visibleDifferences = 0;
        for (let i = 0; i < source.data.length; i += 4) {
          const a = source.data[i + 3];
          const b = output.data[i + 3];
          let worst = 0;
          for (let c = 0; c < 3; c += 1) {
            const before = (source.data[i + c] * a + 255 * (255 - a)) / 255;
            const after = (output.data[i + c] * b + 255 * (255 - b)) / 255;
            squared += (before - after) ** 2;
            worst = Math.max(worst, Math.abs(before - after));
          }
          maxAlphaError = Math.max(maxAlphaError, Math.abs(a - b));
          if (a === 0 && b !== 0) transparentLost += 1;
          // Browsers premultiply translucent pixels with slightly different rounding.
          if (a !== b || worst > (a === 255 ? 0 : 2)) visibleDifferences += 1;
        }
        const mse = squared / ((source.data.length / 4) * 3);
        Object.assign(result, {
          psnr: mse === 0 ? 99 : 10 * Math.log10((255 * 255) / mse),
          maxAlphaError,
          transparentLost,
          visibleDifferences,
        });
      }
      worker.terminate();
      return results;
    },
    { fixture, jobs },
  );
}

const ascii = (bytes: number[], start: number, end: number) => String.fromCharCode(...bytes.slice(start, end));

function expectFormat(result: Result, type: Type) {
  expect(result.blobType).toBe(type);
  if (type === "image/png") expect(result.head.slice(1, 4)).toEqual([80, 78, 71]);
  if (type === "image/jpeg") expect(result.head.slice(0, 3)).toEqual([255, 216, 255]);
  if (type === "image/webp") expect(ascii(result.head, 8, 12)).toBe("WEBP");
  if (type === "image/avif") expect(ascii(result.head, 4, 12)).toBe("ftypavif");
}

/**
 * One row per encoder. The input is a PNG, so a PNG result that would be larger than it is
 * replaced by the original; other formats always return the encoder's own file.
 */
const ENCODERS: Array<{ name: string; job: Job; used: string[]; floor: number; alpha: "exact" | "close" | "none" }> = [
  { name: "palette PNG", job: { engine: "rust", type: "image/png", quality: 0.82 }, used: ["rust", "rust-lossless"], floor: 29, alpha: "close" },
  { name: "lossless PNG", job: { engine: "oxipng", type: "image/png", quality: 0.82 }, used: ["oxipng"], floor: 99, alpha: "exact" },
  { name: "JPEG", job: { engine: "mozjpeg", type: "image/jpeg", quality: 0.82 }, used: ["mozjpeg"], floor: 33, alpha: "none" },
  { name: "lossy WebP", job: { engine: "webp", type: "image/webp", quality: 0.82 }, used: ["webp"], floor: 33, alpha: "exact" },
  { name: "lossless WebP", job: { engine: "webp", type: "image/webp", quality: 1 }, used: ["webp-lossless"], floor: 45, alpha: "exact" },
  { name: "AVIF", job: { engine: "avif", type: "image/avif", quality: 0.82 }, used: ["avif"], floor: 33, alpha: "close" },
];

test.describe("Rust encoders in the browser", () => {
  test.beforeEach(async ({ page }) => openWorkerPage(page));

  for (const { name, job, used, floor, alpha } of ENCODERS) {
    test(`${name}: decodes, keeps its size and meets the quality floor`, async ({ page }) => {
      const [result] = await run(page, { kind: "photo", width: 321, height: 243 }, [job]);
      expect(result.success, result.error).toBe(true);
      expect(used).toContain(result.engineUsed);
      expectFormat(result, job.type);
      expect([result.width, result.height]).toEqual([321, 243]);
      expect(result.psnr).toBeGreaterThanOrEqual(floor);
      expect(result.maxAlphaError).toBe(0);
      expect(result.size).toBeLessThanOrEqual(job.type === "image/png" ? result.inputSize : 321 * 243 * 4);
    });

    test(`${name}: ${alpha === "none" ? "flattens transparency onto white" : "keeps transparency"}`, async ({ page }) => {
      const [result] = await run(page, { kind: "alpha", width: 256, height: 192 }, [job]);
      expect(result.success, result.error).toBe(true);
      expect([...used, "original-retained"]).toContain(result.engineUsed);
      expectFormat(result, job.type);
      expect([result.width, result.height]).toEqual([256, 192]);
      // The canvas stores premultiplied colour, so soft pixels round by a level or two.
      expect(result.psnr).toBeGreaterThanOrEqual(Math.min(floor, 45) - 4);
      if (alpha === "none") {
        expect(result.maxAlphaError).toBe(255);
      } else {
        expect(result.transparentLost).toBe(0);
        expect(result.maxAlphaError).toBeLessThanOrEqual(alpha === "exact" ? 0 : 24);
      }
    });

    test(`${name}: handles 1×1, single rows, single columns and odd sizes`, async ({ page }) => {
      for (const [width, height] of [
        [1, 1],
        [1, 37],
        [37, 1],
        [3, 5],
        [17, 9],
      ]) {
        const [result] = await run(page, { kind: "photo", width, height }, [job]);
        expect(result.success, `${width}×${height}: ${result.error}`).toBe(true);
        // Tiny PNGs can be smaller than any re-encode, which keeps the original.
        expect([...used, "original-retained"], `${width}×${height}`).toContain(result.engineUsed);
        expect([result.width, result.height]).toEqual([width, height]);
      }
    });
  }

  test("lossless WebP at quality 100 changes no visible pixel", async ({ page }) => {
    const [result] = await run(page, { kind: "alpha", width: 120, height: 80 }, [
      { engine: "webp", type: "image/webp", quality: 1 },
    ]);
    expect(result.success, result.error).toBe(true);
    expect(result.engineUsed).toBe("webp-lossless");
    expect(result.visibleDifferences).toBe(0);
  });

  test("Auto-pilot uses the Rust encoder of every output format", async ({ page }) => {
    const results = await run(
      page,
      { kind: "photo", width: 320, height: 240 },
      (["image/jpeg", "image/png", "image/webp", "image/avif"] as const).map((type) => ({
        engine: "browser" as const,
        type,
        quality: 0.82,
        autoPilot: true,
      })),
    );
    for (const result of results) {
      expect(result.success, result.error).toBe(true);
      expect(engineLineage(result.engineUsed), result.engineUsed).toBe("Rust");
    }
    expect(results.map((r) => r.blobType)).toEqual(["image/jpeg", "image/png", "image/webp", "image/avif"]);
  });

  test("an image above the recycle threshold replaces the module and the next job still works", async ({ page }) => {
    test.setTimeout(180_000);
    const job: Job = { engine: "mozjpeg", type: "image/jpeg", quality: 0.6 };
    const results = await run(page, { kind: "photo", width: 4200, height: 3000 }, [job, job]);
    for (const result of results) {
      expect(result.success, result.error).toBe(true);
      expect(result.engineUsed).toBe("mozjpeg");
      expect([result.width, result.height]).toEqual([4200, 3000]);
    }
    expect(results[1].size).toBe(results[0].size);
  });
});

test.describe("Rust codec loading and fallbacks", () => {
  const codecRequests = (context: BrowserContext) => {
    const seen: string[] = [];
    context.on("request", (request) => {
      const match = /zbm_(png|jpeg|webp|avif)_bg\.[^/]*\.wasm/.exec(request.url());
      if (match) seen.push(match[1]);
    });
    return seen;
  };

  test("a job downloads only the codec it needs", async ({ page, context }) => {
    const requests = codecRequests(context);
    await openWorkerPage(page);
    expect(requests).toEqual([]);
    const [result] = await run(page, { kind: "photo", width: 64, height: 48 }, [
      { engine: "mozjpeg", type: "image/jpeg", quality: 0.8 },
    ]);
    expect(result.success, result.error).toBe(true);
    expect([...new Set(requests)]).toEqual(["jpeg"]);
  });

  for (const [codec, job, fallback] of [
    ["jpeg", { engine: "mozjpeg", type: "image/jpeg", quality: 0.8 }, "browser-jpeg-fallback"],
    ["avif", { engine: "avif", type: "image/avif", quality: 0.8 }, "webp-fallback"],
    ["webp", { engine: "webp", type: "image/webp", quality: 0.8 }, "browser-webp-fallback"],
    ["png", { engine: "oxipng", type: "image/png", quality: 0.8 }, "browser-png-fallback"],
  ] as const) {
    test(`if the ${codec} module cannot load, the result says which fallback encoded it`, async ({ page, context }) => {
      await context.route(`**/zbm_${codec}_bg.*.wasm`, (route) => route.abort());
      await openWorkerPage(page);
      const [result] = await run(page, { kind: "photo", width: 96, height: 64 }, [job]);
      expect(result.success, result.error).toBe(true);
      expect([fallback, "original-retained"]).toContain(result.engineUsed);
    });
  }

  test("published benchmark rows are complete and comparable", () => {
    const keys = BENCHMARK_ROWS.map((row) => `${row.corpus}|${row.codec}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const row of BENCHMARK_ROWS) {
      expect(row.bytes).toBeGreaterThan(0);
      expect(row.ratio).toBeGreaterThan(0);
      expect(row.browserMs).toBeGreaterThan(0);
      expect(row.psnr === null).toBe(row.format.includes("lossless"));
      // Native times exist only for the Rust encoders the app ships.
      expect(row.nativeMs === null).toBe(!row.shipped);
      if (row.shipped) expect(row.language).toBe("Rust");
    }
    for (const format of BENCHMARK.formats) {
      const measured = BENCHMARK_ROWS.filter((row) => row.format === format.format);
      expect(measured.filter((row) => row.shipped).length, format.id).toBeGreaterThan(0);
      expect(measured.filter((row) => !row.shipped).length, format.id).toBeGreaterThan(0);
    }
  });

  test("every picker engine and codec row has an honest label", () => {
    for (const choice of ENGINE_CHOICES) expect(choice.label).not.toMatch(/OxiPNG|libavif/);
    for (const codec of CODECS) {
      expect(codec.language).toBe("Rust");
      for (const id of codec.engineIds) {
        expect(engineLineage(id)).toBe("Rust");
        expect(engineLabel(id)).not.toBe(id);
      }
    }
    expect(engineLineage("browser-jpeg-fallback")).toBe("Browser");
    expect(engineLineage("original-retained")).toBeNull();
  });
});
