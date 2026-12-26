/**
 * What a reader can see: every piece of text, its size, and its contrast against the pixels
 * actually painted behind it (glass included), found by photographing the page with the ink
 * taken out.
 */
import { expect, type Page } from "@playwright/test";
import { contrast, readPng } from "./pixels";

interface Sample {
  id: number;
  text: string;
  /** Text colour as painted, alpha 0 to 1, ancestors' opacity included. */
  colour: [number, number, number, number];
  size: number;
  weight: number;
  boxes: Array<{ x: number; y: number; width: number; height: number }>;
}

/** Number every visible, enabled element under `root` that shows text. Returns how many. */
async function markText(page: Page, root: string) {
  return page.evaluate((root) => {
    let next = 0;
    for (const element of document.querySelectorAll("[data-qa-text]")) element.removeAttribute("data-qa-text");
    for (const element of document.querySelectorAll<HTMLElement>(`${root}, ${root} *`)) {
      const owns =
        element instanceof HTMLSelectElement ||
        Array.from(element.childNodes).some((node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim());
      if (!owns || element.closest("option, script, style, noscript, next-route-announcer")) continue;
      if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const box = element.getBoundingClientRect();
      // Screen-reader-only text is clipped to a pixel.
      if (box.width <= 1 || box.height <= 1 || element.closest(".sr-only:not(.sm\\:not-sr-only)")) continue;
      // WCAG exempts the text of disabled controls.
      if (element.closest(':disabled, [aria-disabled="true"]')) continue;
      element.dataset.qaText = String(next++);
    }
    return next;
  }, root);
}

/** The numbered texts wholly on screen and not covered by anything, where they now are. */
async function onScreen(page: Page, done: number[]): Promise<Sample[]> {
  return page.evaluate((done) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    const rgba = (colour: string): [number, number, number, number] => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = colour;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
      return [r, g, b, a / 255];
    };
    const samples = [];
    for (const element of document.querySelectorAll<HTMLElement>("[data-qa-text]")) {
      const id = Number(element.dataset.qaText);
      if (done.includes(id)) continue;
      const rects: DOMRect[] = [];
      if (element instanceof HTMLSelectElement) {
        const box = element.getBoundingClientRect();
        rects.push(new DOMRect(box.x + 12, box.y + 12, box.width - 44, box.height - 24));
      } else {
        for (const node of element.childNodes) {
          if (node.nodeType !== Node.TEXT_NODE || !node.textContent!.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(node);
          rects.push(...range.getClientRects());
        }
      }
      // Truncated names run past their box; only the part inside it is painted.
      const clip = element.getBoundingClientRect();
      const clips = getComputedStyle(element).overflowX !== "visible";
      const boxes = rects
        .map((rect) => {
          const right = clips ? Math.min(rect.right, clip.right) : rect.right;
          return { x: rect.x, y: rect.y, width: right - rect.x, height: rect.height };
        })
        .filter((box) => box.width >= 2 && box.height >= 2);
      const visible = boxes.every((box) => {
        if (box.x < 0 || box.y < 0 || box.x + box.width > innerWidth + 0.5 || box.y + box.height > innerHeight + 0.5) return false;
        // All four corners and the middle: text half under the dock is measured at another scroll.
        return [
          [0.5, 0.5],
          [0, 0],
          [1, 0],
          [0, 1],
          [1, 1],
        ].every(([across, down]) => {
          const top = document.elementFromPoint(
            box.x + 1 + across * (box.width - 2),
            box.y + 1 + down * (box.height - 2),
          );
          // A button may draw its label letter by letter: a neighbour in the same control
          // overlapping by a pixel does not hide anything.
          const control = element.closest("button, a");
          return Boolean(top && (element.contains(top) || top.contains(element) || control?.contains(top)));
        });
      });
      if (!visible || !boxes.length) continue;
      let opacity = 1;
      for (let node: Element | null = element; node; node = node.parentElement) opacity *= Number(getComputedStyle(node).opacity);
      const style = getComputedStyle(element);
      const [r, g, b, a] = rgba(style.color);
      samples.push({
        id,
        text: (element.textContent ?? "").trim().slice(0, 60),
        colour: [r, g, b, a * opacity] as [number, number, number, number],
        size: parseFloat(style.fontSize),
        weight: Number(style.fontWeight),
        boxes,
      });
    }
    return samples;
  }, done);
}

const INKLESS = `*, *::before, *::after {
  color: transparent !important;
  -webkit-text-fill-color: transparent !important;
  text-shadow: none !important;
  text-decoration-color: transparent !important;
  transition: none !important;
  animation: none !important;
}`;

/**
 * Hold every text under `root` to WCAG AA. The page is walked a part-screen at a time so that
 * text behind the sticky dock at one position is measured at another.
 */
export async function expectReadable(page: Page, state: string, root = "body") {
  const total = await markText(page, root);
  expect(total, `${state}: text to measure`).toBeGreaterThan(0);
  const done: number[] = [];
  const failures: string[] = [];
  const { height, scroll } = await page.evaluate(() => ({ height: innerHeight, scroll: document.documentElement.scrollHeight }));
  const scroller = root === "body" ? scroll : height;

  const measureWhatShows = async () => {
    // Two frames for layout and the glass, then a beat for anything it redraws.
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 60)))),
    );
    const samples = await onScreen(page, done);
    if (!samples.length) return;
    const bare = readPng(await page.screenshot({ scale: "css", style: INKLESS }));

    for (const sample of samples) {
      const ratios: number[] = [];
      for (const box of sample.boxes) {
        for (let py = Math.ceil(box.y); py < Math.min(box.y + box.height, bare.height); py += 2) {
          for (let px = Math.ceil(box.x); px < Math.min(box.x + box.width, bare.width); px += 2) {
            const behind = bare.at(px, py);
            const alpha = sample.colour[3];
            const ink = behind.map((value, i) => sample.colour[i] * alpha + value * (1 - alpha));
            ratios.push(contrast(ink, behind));
          }
        }
      }
      if (!ratios.length) continue;
      done.push(sample.id);
      ratios.sort((a, b) => a - b);
      // The fifth percentile: a stray pixel of an edge or a border is not the background.
      const ratio = ratios[Math.floor(ratios.length * 0.05)];
      const large = sample.size >= 24 || (sample.size >= 18.66 && sample.weight >= 700);
      if (ratio < (large ? 3 : 4.5)) failures.push(`"${sample.text}" ${ratio.toFixed(2)}:1 at ${sample.size}px`);
    }
  };

  for (let y = 0; y === 0 || (y < scroller - height / 2 && done.length < total); y += Math.floor(height / 3)) {
    await page.evaluate((y) => window.scrollTo({ top: y, behavior: "instant" }), y);
    await measureWhatShows();
  }
  // What the walk did not reach is inside something that scrolls, such as the benchmark table.
  // "end" as well as "center": the table's sticky first column covers whatever stops beside it.
  for (const inline of ["center", "end"] as const) {
    for (let id = 0; id < total; id += 1) {
      if (done.includes(id)) continue;
      await page
        .locator(`[data-qa-text="${id}"]`)
        .evaluate((element, inline) => element.scrollIntoView({ block: "center", inline, behavior: "instant" }), inline);
      await measureWhatShows();
    }
  }

  const missed = await page.evaluate(
    (done) =>
      Array.from(document.querySelectorAll<HTMLElement>("[data-qa-text]"))
        .filter((element) => !done.includes(Number(element.dataset.qaText)))
        .map((element) => (element.textContent ?? "").trim().slice(0, 60)),
    done,
  );
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  expect(missed, `${state}: text that was never seen unobstructed`).toEqual([]);
  expect(failures, `${state}: text below WCAG AA`).toEqual([]);
}

/** Visible text under `root` smaller than 12px. */
export async function smallText(page: Page, root = "body") {
  await markText(page, root);
  return page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>("[data-qa-text]"))
      .filter((element) => parseFloat(getComputedStyle(element).fontSize) < 12)
      .map((element) => `${(element.textContent ?? "").trim().slice(0, 40)} ${getComputedStyle(element).fontSize}`),
  );
}
