import { expect, test, type Page } from "@playwright/test";

/**
 * Drives the compression worker directly (no UI selectors) so these checks survive UI redesigns.
 * The app's own Worker construction is observed to learn the worker script URL.
 */

interface WorkerReply {
  success?: boolean;
  error?: string;
  engineUsed?: string;
  blobType?: string;
  size?: number;
  width?: number;
  height?: number;
  topLeft?: number[];
  bytes?: number[];
}

type Options = {
  engine: "browser" | "mozjpeg" | "oxipng" | "webp" | "avif";
  type: "image/jpeg" | "image/png" | "image/webp" | "image/avif";
  quality?: number;
  autoPilot?: boolean;
  declaredType?: string;
};

type Fixture =
  | { kind: "canvas"; mime: "image/png" | "image/jpeg"; alpha?: boolean; exifOrientation?: number; pad?: number }
  | { kind: "bytes"; bytes: number[] };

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

function run(page: Page, fixture: Fixture, options: Options): Promise<WorkerReply> {
  return page.evaluate(
    async ({ fixture, options }) => {
      let bytes: Uint8Array;
      let mime: string;
      if (fixture.kind === "bytes") {
        bytes = Uint8Array.from(fixture.bytes);
        mime = options.declaredType ?? "image/png";
      } else {
        const canvas = document.createElement("canvas");
        canvas.width = 320;
        canvas.height = 240;
        const ctx = canvas.getContext("2d")!;
        if (fixture.alpha) {
          // Top half fully transparent, bottom half opaque red.
          ctx.fillStyle = "#ff0000";
          ctx.fillRect(0, 120, 320, 120);
        } else {
          for (let i = 0; i < 400; i += 1) {
            ctx.fillStyle = `hsl(${(i * 37) % 360} 70% 50%)`;
            ctx.fillRect((i * 13) % 320, (i * 29) % 240, 20, 20);
          }
        }
        const blob: Blob = await new Promise((resolve) =>
          canvas.toBlob((b) => resolve(b!), fixture.mime, 0.98),
        );
        let raw = new Uint8Array(await blob.arrayBuffer());
        if (fixture.exifOrientation) {
          // Insert an APP1 EXIF segment carrying the Orientation tag right after SOI.
          const exif = [
            0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1,
            0, fixture.exifOrientation, 0, 0, 0, 0, 0, 0,
          ];
          const length = exif.length + 2;
          raw = Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, length >> 8, length & 255, ...exif, ...raw.slice(2)]);
        }
        bytes = raw;
        mime = options.declaredType ?? fixture.mime;
      }

      const file = new File([bytes as BlobPart], "fixture", { type: mime });
      const url = (window as unknown as { __workerUrl: string }).__workerUrl;
      const worker = new Worker(url);
      const reply = await new Promise<Record<string, unknown>>((resolve) => {
        worker.onmessage = (event) => {
          if (event.data?.type !== "log") resolve(event.data);
        };
        worker.postMessage({
          file,
          quality: options.quality ?? 0.5,
          type: options.type,
          id: "t1",
          engine: options.engine,
          autoPilot: options.autoPilot ?? false,
        });
      });
      worker.terminate();

      const out: Record<string, unknown> = {
        success: reply.success,
        error: reply.error,
        engineUsed: reply.engineUsed,
      };
      const blob = reply.blob as Blob | undefined;
      if (blob) {
        out.blobType = blob.type;
        out.size = blob.size;
        const bitmap = await createImageBitmap(blob);
        out.width = bitmap.width;
        out.height = bitmap.height;
        const c = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
        c.drawImage(bitmap, 0, 0);
        out.topLeft = Array.from(c.getImageData(10, 10, 1, 1).data);
        bitmap.close();
        out.bytes = Array.from(new Uint8Array(await blob.arrayBuffer()).slice(0, 4));
      }
      return out as WorkerReply;
    },
    { fixture, options },
  );
}

test.describe("compression worker (direct)", () => {
  test.beforeEach(async ({ page }) => openWorkerPage(page));

  test("transparent PNG converted to JPEG is flattened onto white, not black (MozJPEG)", async ({ page }) => {
    const reply = await run(page, { kind: "canvas", mime: "image/png", alpha: true }, { engine: "mozjpeg", type: "image/jpeg" });
    expect(reply.success, reply.error).toBe(true);
    expect(reply.blobType).toBe("image/jpeg");
    for (const channel of reply.topLeft!.slice(0, 3)) expect(channel).toBeGreaterThan(240);
  });

  test("transparent PNG converted to JPEG is flattened onto white (browser encoder)", async ({ page }) => {
    const reply = await run(page, { kind: "canvas", mime: "image/png", alpha: true }, { engine: "browser", type: "image/jpeg" });
    expect(reply.success, reply.error).toBe(true);
    expect(reply.blobType).toBe("image/jpeg");
    for (const channel of reply.topLeft!.slice(0, 3)) expect(channel).toBeGreaterThan(240);
  });

  test("EXIF orientation is applied to the pixels", async ({ page }) => {
    const reply = await run(
      page,
      { kind: "canvas", mime: "image/jpeg", exifOrientation: 6 },
      { engine: "mozjpeg", type: "image/jpeg", quality: 0.3 },
    );
    expect(reply.success, reply.error).toBe(true);
    expect(reply.engineUsed).toBe("mozjpeg");
    expect([reply.width, reply.height]).toEqual([240, 320]);
  });

  test("zero-byte files fail with a clear message", async ({ page }) => {
    const reply = await run(page, { kind: "bytes", bytes: [] }, { engine: "mozjpeg", type: "image/jpeg" });
    expect(reply.success).toBe(false);
    expect(reply.error).toMatch(/empty/i);
  });

  test("HEIC data is rejected by content, whatever its declared type", async ({ page }) => {
    const heic = [0, 0, 0, 24, ...Array.from("ftypheic", (c) => c.charCodeAt(0)), 0, 0, 0, 0, ...Array.from("heicmif1", (c) => c.charCodeAt(0))];
    const reply = await run(page, { kind: "bytes", bytes: heic }, { engine: "mozjpeg", type: "image/jpeg", declaredType: "image/jpeg" });
    expect(reply.success).toBe(false);
    expect(reply.error).toMatch(/HEIC/);
  });

  test("an image far beyond the pixel budget is refused before decoding", async ({ page }) => {
    const be32 = (v: number) => [v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
    const text = (s: string) => Array.from(s, (c) => c.charCodeAt(0));
    const png = [0x89, ...text("PNG"), 13, 10, 26, 10, ...be32(13), ...text("IHDR"), ...be32(40_000), ...be32(40_000), 8, 0, 0, 0, 0, 0, 0, 0, 0, ...be32(0), ...text("IEND"), 0, 0, 0, 0];
    const reply = await run(page, { kind: "bytes", bytes: png }, { engine: "oxipng", type: "image/png" });
    expect(reply.success).toBe(false);
    expect(reply.error).toMatch(/too large/i);
  });

  test("an animated PNG is kept as the original instead of being flattened to one frame", async ({ page }) => {
    const text = (s: string) => Array.from(s, (c) => c.charCodeAt(0));
    const be32 = (v: number) => [v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
    // Reuse a real PNG and splice an acTL chunk after IHDR.
    const base = await page.evaluate(async () => {
      const c = document.createElement("canvas");
      c.width = 64;
      c.height = 64;
      c.getContext("2d")!.fillRect(0, 0, 32, 32);
      const b: Blob = await new Promise((r) => c.toBlob((x) => r(x!), "image/png"));
      return Array.from(new Uint8Array(await b.arrayBuffer()));
    });
    // A valid APNG needs correct CRCs and an fcTL control chunk; strict decoders reject anything less.
    const crc32 = (data: number[]) => {
      let c = ~0;
      for (const byte of data) {
        c ^= byte;
        for (let k = 0; k < 8; k += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
      }
      return ~c >>> 0;
    };
    const chunk = (type: string, data: number[]) => {
      const body = [...text(type), ...data];
      return [...be32(data.length), ...body, ...be32(crc32(body))];
    };
    const acTL = chunk("acTL", [...be32(1), ...be32(0)]);
    const fcTL = chunk("fcTL", [...be32(0), ...be32(64), ...be32(64), ...be32(0), ...be32(0), 0, 1, 0, 10, 0, 0]);
    const apng = [...base.slice(0, 33), ...acTL, ...fcTL, ...base.slice(33)];
    const reply = await run(page, { kind: "bytes", bytes: apng }, { engine: "oxipng", type: "image/png" });
    expect(reply.success, reply.error).toBe(true);
    expect(reply.engineUsed).toBe("original-retained");
    expect(reply.size).toBe(apng.length);
  });

  test("choosing AVIF output with the browser engine still produces AVIF", async ({ page }) => {
    const reply = await run(page, { kind: "canvas", mime: "image/png" }, { engine: "browser", type: "image/avif" });
    expect(reply.success, reply.error).toBe(true);
    expect(reply.blobType).toBe("image/avif");
  });
});
