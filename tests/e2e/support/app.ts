/**
 * The page as a user drives it, and the two invariants every journey carries: no console or
 * page errors, and no request to any origin but the application's own.
 */
import { readFile } from "node:fs/promises";
import { expect, test as base, type Download, type Locator, type Page } from "@playwright/test";
import type { Fixture, ImageType } from "./images";

export const test = base.extend<{ invariants: void }>({
  invariants: [
    async ({ context, baseURL }, use) => {
      const origin = new URL(baseURL!).origin;
      const errors: string[] = [];
      const outside: string[] = [];
      let requests = 0;

      context.on("console", (message) => {
        if (message.type() === "error") errors.push(`console: ${message.text()}`);
      });
      context.on("weberror", (error) => errors.push(`page: ${error.error().message}`));
      context.on("request", (request) => {
        const url = new URL(request.url());
        if (url.protocol === "blob:" || url.protocol === "data:") return;
        requests += 1;
        if (url.origin !== origin || /\/(analytics|collect|telemetry|beacon|track)(\/|$)/i.test(url.pathname)) {
          outside.push(request.url());
        }
      });

      await use();

      expect.soft(errors, "console and page errors").toEqual([]);
      expect.soft(outside, "requests outside the application").toEqual([]);
      // A journey that never loaded the page would pass the two checks above by saying nothing.
      if (test.info().annotations.every((note) => note.type !== "no-page")) {
        expect(requests, "the request listener saw the page load").toBeGreaterThan(0);
      }
    },
    { auto: true },
  ],
});

export { expect };

/** Load the app and wait until React answers: a file chosen before that would be lost. */
const listening = new WeakSet<Page>();

export async function openApp(page: Page) {
  // Listening from the start: a chooser subscribed to just before a key press can miss it.
  if (!listening.has(page)) page.on("filechooser", () => {});
  listening.add(page);
  await page.goto("/");
  await hydrated(page);
}

export async function hydrated(page: Page) {
  await page.waitForFunction(() => {
    const picker = document.querySelector('input[type="file"]');
    return Boolean(picker && Object.keys(picker).some((key) => key.startsWith("__reactProps")));
  });
}

export const picker = (page: Page) => page.getByRole("button", { name: /^(Choose images|Add more images)$/ });
export const compressButton = (page: Page) => page.getByRole("button", { name: /^Compress \d+/ });
export const queue = (page: Page) => page.getByRole("list", { name: "Batch queue" });
export const frames = (page: Page) => queue(page).getByRole("listitem");
export const toolbar = (page: Page) => page.getByRole("toolbar", { name: "Batch actions" });
export const notice = (page: Page) => page.getByRole("status").filter({ hasText: /Skipped|Batch cancelled|worker|ZIP/ });

export const frame = (page: Page, name: string) =>
  frames(page).filter({ has: page.getByRole("button", { name: `Preview ${name}`, exact: true }) });

/** Pick files the way a user does: press the button, answer the chooser. */
export async function choose(page: Page, files: Fixture[]) {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), picker(page).click()]);
  await chooser.setFiles(files);
}

export async function settled(page: Page, count: number, timeout = 60_000) {
  await expect(queue(page).locator('li[data-status="done"], li[data-status="error"]')).toHaveCount(count, { timeout });
}

/** Press Compress and wait for every frame to finish. */
export async function compress(page: Page) {
  await compressButton(page).click();
  await settled(page, await frames(page).count());
}

/** Below 1024px the settings fold behind a button once files are queued. */
export async function openSettings(page: Page) {
  const button = page.getByRole("button", { name: "Settings", exact: true });
  if ((await button.isVisible()) && (await button.getAttribute("aria-expanded")) === "false") await button.click();
}

export async function setOptions(page: Page, options: { format?: "auto" | ImageType; engine?: string; quality?: number }) {
  await openSettings(page);
  if (options.engine) await page.getByRole("combobox", { name: "Engine" }).selectOption(options.engine);
  if (options.format) await page.getByRole("combobox", { name: "Format" }).selectOption(options.format);
  if (options.quality !== undefined) await page.getByRole("slider", { name: "Quality" }).fill(String(options.quality));
}

export async function clear(page: Page) {
  await toolbar(page).getByRole("button", { name: "Clear" }).click();
  await expect(queue(page)).toHaveCount(0);
}

export interface Saved {
  name: string;
  bytes: Buffer;
}

async function read(download: Download): Promise<Saved> {
  return { name: download.suggestedFilename(), bytes: await readFile(await download.path()) };
}

/** Click something that saves a file, and read what was saved. */
export async function save(page: Page, control: Locator): Promise<Saved> {
  const [download] = await Promise.all([page.waitForEvent("download"), control.click()]);
  return read(download);
}

export const downloadOf = (page: Page, item: Locator) => save(page, item.getByRole("button", { name: /^Download / }));

/** The page scrolls smoothly: wait until it has arrived before measuring where things are. */
export async function scrolled(page: Page) {
  await page.evaluate(async () => {
    let last = -1;
    let same = 0;
    while (same < 4) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      same = window.scrollY === last ? same + 1 : 0;
      last = window.scrollY;
    }
  });
}

export const bytesOut = async (item: Locator) => Number(await item.getAttribute("data-bytes-out"));

/** Ask the browser to decode the bytes. Null means it could not. */
export function decode(page: Page, bytes: Buffer, type: string) {
  return page.evaluate(
    async ({ base64, type }) => {
      const data = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
      try {
        const bitmap = await createImageBitmap(new Blob([data], { type }));
        const size = { width: bitmap.width, height: bitmap.height };
        bitmap.close();
        return size;
      } catch {
        return null;
      }
    },
    { base64: bytes.toString("base64"), type },
  );
}

export interface Reply {
  name: string;
  success: boolean;
  engineUsed?: string;
  size?: number;
  type?: string;
  error?: string;
}

/** Listen to what the compression worker says. Call before openApp. */
export async function spyOnWorker(page: Page) {
  await page.addInitScript(() => {
    const replies: unknown[] = [];
    Object.defineProperty(window, "__replies", { value: replies });
    const Native = window.Worker;
    window.Worker = class extends Native {
      private names = new Map<string, string>();
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.addEventListener("message", ({ data }) => {
          if (!data || data.type === "log") return;
          replies.push({
            name: this.names.get(data.id),
            success: data.success,
            engineUsed: data.engineUsed,
            size: data.size,
            type: data.blob?.type,
            error: data.error,
          });
        });
      }
      postMessage(message: { id: string; file: File }, transfer?: Transferable[] | StructuredSerializeOptions) {
        this.names.set(message.id, message.file.name);
        super.postMessage(message, transfer as Transferable[]);
      }
    };
  });
}

export const workerReplies = (page: Page) =>
  page.evaluate(() => (window as unknown as { __replies: Reply[] }).__replies.slice());

/**
 * Hold matching requests until released. A codec module is fetched only when a job needs it,
 * so holding one keeps that file "Encoding" for exactly as long as a test wants.
 */
export async function hold(page: Page, url: RegExp) {
  let open = () => {};
  const gate = new Promise<void>((resolve) => (open = resolve));
  let held = 0;
  await page.context().route(url, async (route) => {
    held += 1;
    await gate;
    // The worker that asked may have been terminated while it waited.
    await route.continue().catch(() => {});
  });
  return {
    held: () => held,
    release: () => open(),
  };
}
