import { expect, test, type Page } from "@playwright/test";
import {
  RUST_ENGINE_FACTS,
  RUST_MAX_SIZE_RATIO,
  chooseAutoPilotPng,
  minimumPalettePsnr,
} from "../src/lib/rust-engine";
import { ENGINE_CHOICES, createCompressionRequest, engineLabel } from "../src/lib/compression";

/**
 * Drives the compression worker directly (like worker.spec.ts) with ZeroByteMode's Rust engine.
 * Fixtures are drawn in the page, so they are deterministic and need no binary files.
 */

type FixtureKind = "photo" | "graphic" | "alpha" | "few-colours" | "noise";

interface Fixture {
  kind: FixtureKind;
  width: number;
  height: number;
}

interface Job {
  engine: "rust" | "oxipng" | "mozjpeg";
  type: "image/png" | "image/jpeg";
  quality: number;
  autoPilot?: boolean;
}

interface EngineDetail {
  colours: number;
  psnr: number;
  lossless: boolean;
  comparedWith?: { engine: string; size: number };
  winner?: { engine: string; size: number };
  loser?: { engine: string; size: number };
  kept?: "rust" | "lossless";
}

interface JobResult {
  success: boolean;
  error?: string;
  engineUsed?: string;
  engineDetail?: EngineDetail;
  inputSize: number;
  size: number;
  blobType: string;
  head: number[];
  width: number;
  height: number;
  ms: number;
  /** Pixel comparison of decoded output against decoded input. */
  identical: boolean;
  /** PSNR (dB) over premultiplied RGB and alpha; 99 when identical. */
  psnr: number;
  meanAlphaError: number;
  maxAlphaError: number;
  transparentPixels: number;
  transparentLost: number;
  opaquePixels: number;
  opaqueLost: number;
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

/** Run jobs on one fixture in one worker. With `warmUp`, each engine first runs once untimed. */
function runJobs(page: Page, fixture: Fixture, jobs: Job[], warmUp = false): Promise<JobResult[]> {
  return page.evaluate(
    async ({ fixture, jobs, warmUp }) => {
      const { kind, width, height } = fixture;
      let seed = 0x2545f491;
      const random = () => {
        seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
        return seed / 2 ** 32;
      };

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d")!;
      if (kind === "photo" || kind === "alpha") {
        if (kind === "photo") {
          const sky = ctx.createLinearGradient(0, 0, 0, height);
          sky.addColorStop(0, "#5b86c5");
          sky.addColorStop(0.55, "#d9c7a8");
          sky.addColorStop(1, "#3f5a2b");
          ctx.fillStyle = sky;
          ctx.fillRect(0, 0, width, height);
        }
        // Soft overlapping blobs give smooth tonal regions, like out-of-focus photo content.
        for (let i = 0; i < 70; i += 1) {
          const x = random() * width;
          const y = random() * height;
          const r = (0.04 + random() * 0.18) * Math.max(width, height);
          const blob = ctx.createRadialGradient(x, y, 0, x, y, r);
          const hue = Math.round(random() * 360);
          blob.addColorStop(0, `hsla(${hue} ${40 + random() * 40}% ${30 + random() * 40}% / ${kind === "alpha" ? 1 : 0.7})`);
          blob.addColorStop(1, `hsla(${hue} 50% 50% / 0)`);
          ctx.fillStyle = blob;
          ctx.fillRect(0, 0, width, height);
        }
        if (kind === "alpha") {
          // Keep the outer border fully transparent.
          ctx.clearRect(0, 0, width, 12);
          ctx.clearRect(0, height - 12, width, 12);
          ctx.clearRect(0, 0, 12, height);
          ctx.clearRect(width - 12, 0, 12, height);
        }
        // Sensor-like noise on visible pixels.
        const data = ctx.getImageData(0, 0, width, height);
        for (let i = 0; i < data.data.length; i += 4) {
          if (data.data[i + 3] === 0) continue;
          for (let c = 0; c < 3; c += 1) data.data[i + c] += Math.round((random() - 0.5) * 10);
        }
        ctx.putImageData(data, 0, 0);
      } else if (kind === "graphic") {
        const gradient = ctx.createLinearGradient(0, 0, width, height);
        gradient.addColorStop(0, "#15122e");
        gradient.addColorStop(0.45, "#7c3aed");
        gradient.addColorStop(1, "#f97316");
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, width, height);
        for (let row = 0; row < 12; row += 1) {
          for (let column = 0; column < 16; column += 1) {
            ctx.fillStyle = `rgba(${(column * 31 + row * 17) % 255}, ${(column * 13 + row * 47) % 255}, ${(column * 7 + row * 29) % 255}, 0.42)`;
            ctx.fillRect(column * 20, row * 20, 14, 14);
          }
        }
        ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
        ctx.font = "700 30px sans-serif";
        ctx.fillText("ZeroByteMode", 34, 112);
      } else if (kind === "few-colours") {
        const colours = ["#000000", "#ffffff", "#e11d48", "#2563eb", "#16a34a", "#facc15", "#7c3aed", "#f97316"];
        for (let i = 0; i < 40; i += 1) {
          ctx.fillStyle = colours[i % colours.length];
          ctx.fillRect(Math.floor(random() * width), Math.floor(random() * height), 10 + Math.floor(random() * 80), 10 + Math.floor(random() * 60));
        }
      } else {
        const data = ctx.createImageData(width, height);
        for (let i = 0; i < data.data.length; i += 1) data.data[i] = i % 4 === 3 ? 255 : Math.floor(random() * 256);
        ctx.putImageData(data, 0, 0);
      }

      const input: Blob = await new Promise((resolve) => canvas.toBlob((b) => resolve(b!), "image/png"));
      const pixelsOf = async (blob: Blob) => {
        const bitmap = await createImageBitmap(blob);
        const c = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
        c.drawImage(bitmap, 0, 0);
        const data = c.getImageData(0, 0, bitmap.width, bitmap.height);
        bitmap.close();
        return data;
      };
      const source = await pixelsOf(input);

      const url = (window as unknown as { __workerUrl: string }).__workerUrl;
      const worker = new Worker(url);
      let counter = 0;
      const send = (job: Job) =>
        new Promise<Record<string, unknown>>((resolve) => {
          const id = `job-${(counter += 1)}`;
          const listener = (event: MessageEvent) => {
            if (event.data?.id !== id || event.data?.type === "log") return;
            worker.removeEventListener("message", listener);
            resolve(event.data);
          };
          worker.addEventListener("message", listener);
          const file = new File([input], "fixture.png", { type: "image/png" });
          worker.postMessage({ file, quality: job.quality, type: job.type, id, engine: job.engine, autoPilot: job.autoPilot ?? false });
        });

      if (warmUp) {
        for (const engine of new Set(jobs.map((job) => job.engine))) {
          await send(jobs.find((job) => job.engine === engine)!);
        }
      }

      const results: JobResult[] = [];
      for (const job of jobs) {
        const started = performance.now();
        const reply = await send(job);
        const ms = performance.now() - started;
        const blob = reply.blob as Blob | undefined;
        const result = {
          success: Boolean(reply.success),
          error: reply.error as string | undefined,
          engineUsed: reply.engineUsed as string | undefined,
          engineDetail: reply.engineDetail as EngineDetail | undefined,
          inputSize: input.size,
          ms: Math.round(ms),
        } as JobResult;
        if (blob) {
          const output = await pixelsOf(blob);
          result.size = blob.size;
          result.blobType = blob.type;
          result.head = Array.from(new Uint8Array(await blob.slice(0, 64).arrayBuffer()));
          result.width = output.width;
          result.height = output.height;
          let identical = output.data.length === source.data.length;
          let squared = 0;
          let alphaSum = 0;
          let alphaMax = 0;
          let transparent = 0;
          let transparentLost = 0;
          let opaque = 0;
          let opaqueLost = 0;
          for (let i = 0; i < source.data.length; i += 4) {
            for (let c = 0; c < 4; c += 1) if (source.data[i + c] !== output.data[i + c]) identical = false;
            // Premultiplied RGB plus alpha: colour under transparent pixels is invisible.
            for (let c = 0; c < 3; c += 1) {
              squared += ((source.data[i + c] * source.data[i + 3] - output.data[i + c] * output.data[i + 3]) / 255) ** 2;
            }
            squared += (source.data[i + 3] - output.data[i + 3]) ** 2;
            const alphaError = Math.abs(source.data[i + 3] - output.data[i + 3]);
            alphaSum += alphaError;
            alphaMax = Math.max(alphaMax, alphaError);
            if (source.data[i + 3] === 0) {
              transparent += 1;
              if (output.data[i + 3] !== 0) transparentLost += 1;
            }
            if (source.data[i + 3] === 255) {
              opaque += 1;
              if (output.data[i + 3] !== 255) opaqueLost += 1;
            }
          }
          const mse = squared / source.data.length;
          Object.assign(result, {
            identical,
            psnr: mse === 0 ? 99 : 10 * Math.log10((255 * 255) / mse),
            meanAlphaError: alphaSum / (source.data.length / 4),
            maxAlphaError: alphaMax,
            transparentPixels: transparent,
            transparentLost,
            opaquePixels: opaque,
            opaqueLost,
          });
        }
        results.push(result);
      }
      worker.terminate();
      return results;
    },
    { fixture, jobs, warmUp },
  );
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const ascii = (bytes: number[], start: number, end: number) => String.fromCharCode(...bytes.slice(start, end));
const pngWidth = (head: number[]) => ((head[16] << 24) | (head[17] << 16) | (head[18] << 8) | head[19]) >>> 0;
const pngHeight = (head: number[]) => ((head[20] << 24) | (head[21] << 16) | (head[22] << 8) | head[23]) >>> 0;

test.describe("ZeroByte Rust engine decisions", () => {
  test("Auto-pilot keeps a palette PNG only when it is meaningfully smaller and good enough", () => {
    const lossy = { size: 40_000, psnr: 31, lossless: false };
    expect(chooseAutoPilotPng(lossy, 100_000, 0.82)).toBe("rust");
    // Not 15% smaller than lossless.
    expect(chooseAutoPilotPng({ ...lossy, size: 90_000 }, 100_000, 0.82)).toBe("oxipng");
    // Below the quality floor.
    expect(chooseAutoPilotPng({ ...lossy, psnr: minimumPalettePsnr(0.82) - 0.1 }, 100_000, 0.82)).toBe("oxipng");
    // Lossless quality never takes a lossy palette.
    expect(chooseAutoPilotPng(lossy, 100_000, 0.96)).toBe("oxipng");
    // An exact palette only has to be smaller.
    expect(chooseAutoPilotPng({ size: 99_999, psnr: 99, lossless: true }, 100_000, 0.96)).toBe("rust");
    expect(chooseAutoPilotPng({ size: 100_000, psnr: 99, lossless: true }, 100_000, 0.5)).toBe("oxipng");
    expect(RUST_MAX_SIZE_RATIO).toBe(0.85);
  });

  test("the engine is selectable, labelled and always writes PNG", () => {
    expect(ENGINE_CHOICES.map((choice) => choice.value)).toContain("rust");
    expect(engineLabel("rust")).toBe("ZeroByte Rust engine");
    expect(engineLabel("rust-lossless")).toBe("ZeroByte Rust engine (lossless)");
    expect(createCompressionRequest("image/jpeg", 70, "image/webp", "rust")).toEqual({
      quality: 0.7,
      type: "image/png",
      engine: "rust",
      autoPilot: false,
    });
    expect(RUST_ENGINE_FACTS.length).toBeGreaterThan(0);
  });
});

test.describe("ZeroByte Rust engine in the worker", () => {
  test.beforeEach(async ({ page }) => openWorkerPage(page));

  test("photographic PNG: valid, same size, far smaller than input and than lossless PNG", async ({ page }) => {
    const [rust, oxipng] = await runJobs(page, { kind: "photo", width: 480, height: 320 }, [
      { engine: "rust", type: "image/png", quality: 0.82 },
      { engine: "oxipng", type: "image/png", quality: 0.82 },
    ]);
    expect(rust.success, rust.error).toBe(true);
    expect(rust.engineUsed).toBe("rust");
    expect(rust.blobType).toBe("image/png");
    expect(rust.head.slice(0, 8)).toEqual(PNG_SIGNATURE);
    expect(ascii(rust.head, 12, 16)).toBe("IHDR");
    expect(rust.head[25]).toBe(3); // indexed colour
    expect([pngWidth(rust.head), pngHeight(rust.head)]).toEqual([480, 320]);
    expect([rust.width, rust.height]).toEqual([480, 320]);
    expect(rust.engineDetail?.lossless).toBe(false);
    expect(rust.engineDetail?.colours).toBeLessThanOrEqual(256);
    expect(rust.engineDetail?.psnr).toBeGreaterThanOrEqual(minimumPalettePsnr(0.82));
    expect(rust.psnr).toBeGreaterThan(28);

    expect(oxipng.success, oxipng.error).toBe(true);
    expect(oxipng.engineUsed).toBe("oxipng");
    expect(rust.size).toBeLessThan(rust.inputSize * 0.5);
    expect(rust.size).toBeLessThan(oxipng.size * RUST_MAX_SIZE_RATIO);
  });

  test("transparency is preserved: clear stays clear, opaque stays opaque, soft edges stay close", async ({ page }) => {
    const [rust] = await runJobs(page, { kind: "alpha", width: 320, height: 240 }, [
      { engine: "rust", type: "image/png", quality: 0.82 },
    ]);
    expect(rust.success, rust.error).toBe(true);
    expect(rust.engineUsed).toBe("rust");
    expect([rust.width, rust.height]).toEqual([320, 240]);
    expect(rust.transparentPixels).toBeGreaterThan(1000);
    expect(rust.transparentLost).toBe(0);
    expect(rust.opaquePixels).toBeGreaterThan(1000);
    expect(rust.opaqueLost).toBe(0);
    // Soft edges are quantised too; the average alpha error stays under 6 of 255 levels.
    expect(rust.meanAlphaError).toBeLessThan(6);
    expect(rust.size).toBeLessThan(rust.inputSize);
  });

  test("images with 256 colours or fewer are stored exactly", async ({ page }) => {
    const [rust] = await runJobs(page, { kind: "few-colours", width: 320, height: 240 }, [
      { engine: "rust", type: "image/png", quality: 0.5 },
    ]);
    expect(rust.success, rust.error).toBe(true);
    expect(rust.engineUsed).toBe("rust-lossless");
    expect(rust.engineDetail?.lossless).toBe(true);
    expect(rust.identical).toBe(true);
    expect(rust.size).toBeLessThan(rust.inputSize);
  });

  test("Auto-pilot PNG uses the Rust engine where it wins and reports what it compared", async ({ page }) => {
    const [auto] = await runJobs(page, { kind: "photo", width: 480, height: 320 }, [
      { engine: "rust", type: "image/png", quality: 0.82, autoPilot: true },
    ]);
    expect(auto.success, auto.error).toBe(true);
    expect(auto.engineUsed).toBe("rust");
    expect(auto.engineDetail?.kept).toBe("rust");
    expect(auto.engineDetail?.comparedWith?.engine).toBe("oxipng");
    expect(auto.size).toBeLessThanOrEqual(auto.engineDetail!.comparedWith!.size * RUST_MAX_SIZE_RATIO);
    // Both sizes are reported: the file returned, and the one that was discarded.
    expect(auto.engineDetail?.winner).toEqual({ engine: "rust", size: auto.size });
    expect(auto.engineDetail?.loser).toEqual(auto.engineDetail?.comparedWith);
  });

  test("Auto-pilot keeps lossless PNG when the palette would hurt quality", async ({ page }) => {
    const [auto] = await runJobs(page, { kind: "noise", width: 128, height: 96 }, [
      { engine: "rust", type: "image/png", quality: 0.82, autoPilot: true },
    ]);
    expect(auto.success, auto.error).toBe(true);
    expect(auto.engineDetail?.kept).toBe("lossless");
    expect(auto.engineDetail?.psnr).toBeLessThan(minimumPalettePsnr(0.82));
    // The discarded palette PNG's size is still reported.
    expect(auto.engineDetail?.winner).toEqual(auto.engineDetail?.comparedWith);
    expect(auto.engineDetail?.loser?.engine).toBe("rust");
    expect(auto.engineDetail?.loser?.size).toBeGreaterThan(0);
    // Noise does not compress; the original PNG is kept when re-encoding is not smaller.
    expect(["oxipng", "original-retained"]).toContain(auto.engineUsed);
    expect(auto.identical).toBe(true);
  });

  test("Auto-pilot at lossless quality does not quantise", async ({ page }) => {
    const [auto] = await runJobs(page, { kind: "photo", width: 160, height: 120 }, [
      { engine: "rust", type: "image/png", quality: 0.96, autoPilot: true },
    ]);
    expect(auto.success, auto.error).toBe(true);
    expect(["oxipng", "original-retained"]).toContain(auto.engineUsed);
    expect(auto.engineDetail).toBeUndefined();
    expect(auto.identical).toBe(true);
  });

  test("benchmark: palette PNG vs lossless PNG vs JPEG, all Rust", async ({ page }) => {
    test.setTimeout(180_000);
    const fixtures: Fixture[] = [
      { kind: "photo", width: 480, height: 320 },
      { kind: "photo", width: 1280, height: 720 },
      { kind: "graphic", width: 320, height: 240 },
      { kind: "alpha", width: 640, height: 480 },
    ];
    const jobs: Job[] = [
      { engine: "rust", type: "image/png", quality: 0.82 },
      { engine: "oxipng", type: "image/png", quality: 0.82 },
      { engine: "mozjpeg", type: "image/jpeg", quality: 0.82 },
    ];
    for (const fixture of fixtures) {
      const results = await runJobs(page, fixture, jobs, true);
      for (const [index, result] of results.entries()) {
        expect(result.success, result.error).toBe(true);
        console.log(
          `RUST_BENCH ${JSON.stringify({
            fixture: `${fixture.kind} ${fixture.width}x${fixture.height}`,
            engine: jobs[index].engine,
            engineUsed: result.engineUsed,
            inputBytes: result.inputSize,
            outputBytes: result.size,
            ms: result.ms,
            psnr: Number(result.psnr.toFixed(1)),
            colours: result.engineDetail?.colours,
          })}`,
        );
      }
    }
  });
});
