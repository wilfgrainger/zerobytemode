/** Journeys 12, 13, 14 and 16: keyboard only, reduced motion, no WebGL2, and contrast. */
import {
  choose,
  clear,
  compress,
  compressButton,
  expect,
  frame,
  frames,
  hold,
  openApp,
  picker,
  queue,
  save,
  scrolled,
  settled,
  test,
  toolbar,
} from "./support/app";
import { expectReadable } from "./support/measure";
import { readPng } from "./support/pixels";
import { jpeg, magicType, photo, png, webp } from "./support/images";
import { fill } from "./support/states";
import JSZip from "jszip";
import type { Page } from "@playwright/test";

const REGISTER_BLUE = [0, 104, 149];

/** The accessible name of whatever has focus, or null on the document itself. */
async function focused(page: Page) {
  const fallback = await page.evaluate(() => {
    const element = document.activeElement as HTMLElement | null;
    return !element || element === document.body ? null : element.textContent!.trim();
  });
  if (fallback === null) return null;
  // The focused control can leave the page between these two looks: then the answer is moot.
  const snapshot = await page.locator("*:focus").ariaSnapshot({ timeout: 2_000 }).catch(() => "");
  return /^- \w+ "((?:[^"\\]|\\.)*)"/.exec(snapshot)?.[1] ?? fallback;
}

/**
 * The focus ring must be 3px of register blue, and must really be on the screen. `painted`
 * remembers controls already photographed, so each is photographed once.
 */
async function expectRing(page: Page, name: string, painted = new Set<string>()) {
  // Some controls transition their colours, the ring's among them.
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const style = getComputedStyle(document.activeElement!);
          return `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}`;
        }),
      { message: `focus ring on ${name}` },
    )
    .toBe(`solid 3px rgb(${REGISTER_BLUE.join(", ")})`);
  if (painted.has(name)) return;
  painted.add(name);
  await scrolled(page);

  const box = await page.evaluate(() => {
    const element = document.activeElement!;
    const rect = element.getBoundingClientRect();
    const reach = parseFloat(getComputedStyle(element).outlineOffset) + 4;
    const x = Math.max(0, Math.floor(rect.x - reach));
    const y = Math.max(0, Math.floor(rect.y - reach));
    return {
      x,
      y,
      width: Math.min(innerWidth, Math.ceil(rect.right + reach)) - x,
      height: Math.min(innerHeight, Math.ceil(rect.bottom + reach)) - y,
      edge: Math.round(rect.width + rect.height),
    };
  });
  expect(box.width > 0 && box.height > 0, `${name} is on screen when focused`).toBe(true);
  await expect
    .poll(
      async () => {
        const shot = readPng(await page.screenshot({ clip: box, scale: "css" }));
        let blue = 0;
        for (let y = 0; y < shot.height; y += 1) {
          for (let x = 0; x < shot.width; x += 1) {
            if (shot.at(x, y).every((value, i) => Math.abs(value - REGISTER_BLUE[i]) <= 24)) blue += 1;
          }
        }
        return blue;
      },
      { message: `painted ring around ${name}` },
    )
    // Half the perimeter, one pixel thick: far less than a whole 3px ring, far more than noise.
    .toBeGreaterThan(box.edge);
}

/** Tab from the top of the document to its end. */
async function tabStops(page: Page, painted: Set<string>) {
  await page.evaluate(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
    (document.activeElement as HTMLElement | null)?.blur();
  });
  // A click on bare page at the top moves the keyboard's starting point there.
  await page.mouse.click(2, 2);
  const names: string[] = [];
  for (let step = 0; step < 80; step += 1) {
    await page.keyboard.press("Tab");
    const name = await focused(page);
    if (name === null) return names;
    names.push(name);
    await expectRing(page, name, painted);
  }
  throw new Error(`Focus never left the page: ${names.join(" | ")}`);
}

/** Reach a control with Tab alone. */
async function tabTo(page: Page, name: string | RegExp, key: "Tab" | "Shift+Tab" = "Tab") {
  for (let step = 0; step < 90; step += 1) {
    const current = await focused(page);
    if (current !== null && (typeof name === "string" ? current === name : name.test(current))) {
      // Let the page finish bringing it into view: a key pressed mid-scroll stops the scroll.
      await scrolled(page);
      return;
    }
    await page.keyboard.press(key);
  }
  throw new Error(`Could not reach ${name} with ${key}`);
}

const wide = (page: Page) => page.viewportSize()!.width >= 1024;
const settingsStops = ["Balanced", "Quality", "Format", "Engine"];
const footerStops = ["GitHub releases", "Release manifest", "Third-party licences", "Report an issue"];

test.describe("J12 keyboard", { tag: "@responsive" }, () => {
  test("J12: Tab visits every control in reading order with a visible register-blue ring", async ({ page }) => {
    // Instant scrolling and colour changes: the ring is what is under test, not the way to it.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openApp(page);
    const painted = new Set<string>();
    const empty = await tabStops(page, painted);
    expect(empty.slice(0, 8)).toEqual(["ZeroByteMode", "View source", "Choose images", ...settingsStops, "Full benchmark results"]);
    expect(empty.slice(-4)).toEqual(footerStops);

    await choose(page, [png("a.png"), await jpeg("b.jpg")]);
    const perFrame = (name: string, done: boolean) => [`Preview ${name}`, ...(done ? [`Download ${name}`] : []), `Remove ${name}`];
    const head = ["ZeroByteMode", "View source", "Add more images", ...(wide(page) ? settingsStops : ["Settings"])];
    const staged = await tabStops(page, painted);
    const before = [...head, ...perFrame("a.png", false), ...perFrame("b.jpg", false), "Compress 2"];
    expect(staged.slice(0, before.length)).toEqual(before);

    await compress(page);
    await expect(toolbar(page).getByRole("button", { name: "Download ZIP" })).toBeEnabled();
    await expect(compressButton(page)).toHaveCount(0);
    const done = await tabStops(page, painted);
    // The toolbar is one stop, on the item last used; the arrows move within it.
    const after = [...head, ...perFrame("a.png", true), ...perFrame("b.jpg", true), "Download ZIP", "Full benchmark results"];
    expect(done.slice(0, after.length)).toEqual(after);
    expect(done.slice(-4)).toEqual(footerStops);
    await tabTo(page, "Download ZIP");
    await page.keyboard.press("ArrowRight");
    await expect(toolbar(page).getByRole("button", { name: "Clear" })).toBeFocused();
    await expectRing(page, "Clear");

    // The dialog's own stops.
    await page.getByRole("button", { name: "Preview a.png" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "Close" })).toBeFocused();
    await expectRing(page, "Close");
    await page.keyboard.press("Tab");
    expect(await focused(page)).toBe("Compare original and compressed");
    await expectRing(page, "Compare original and compressed");
  });

  test("J12: the whole job can be done with the keyboard alone", async ({ page }) => {
    const gate = await hold(page, /zbm_webp_bg[^/]*\.wasm$/);
    await openApp(page);

    await tabTo(page, "Choose images");
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.keyboard.press("Enter")]);
    await chooser.setFiles([await jpeg("first.jpg"), await webp("second.webp"), png("third.png")]);
    await expect(frames(page)).toHaveCount(3);

    if (!wide(page)) {
      await tabTo(page, "Settings");
      await page.keyboard.press("Enter");
    }
    const quality = page.locator('output[for="quality"]');
    await tabTo(page, "Balanced");
    await page.keyboard.press("ArrowRight");
    await expect(quality).toHaveText("92");
    await page.keyboard.press("ArrowLeft");
    await expect(quality).toHaveText("82");
    await tabTo(page, "Quality");
    await page.keyboard.press("ArrowRight");
    await expect(quality).toHaveText("83");
    await page.keyboard.press("ArrowLeft");
    await expect(quality).toHaveText("82");
    const format = page.getByRole("combobox", { name: "Format" });
    await tabTo(page, "Format");
    await page.keyboard.press("ArrowDown");
    await expect(format).toHaveValue("image/jpeg");
    await page.keyboard.press("ArrowUp");
    await expect(format).toHaveValue("auto");
    const engine = page.getByRole("combobox", { name: "Engine" });
    await tabTo(page, "Engine");
    await page.keyboard.press("ArrowDown");
    await expect(engine).toHaveValue("rust");
    await page.keyboard.press("ArrowUp");
    await expect(engine).toHaveValue("autopilot");
    await tabTo(page, "Format", "Shift+Tab");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    await expect(format).toHaveValue("auto");

    // Start, then cancel while the second file is being encoded.
    await tabTo(page, "Compress 3");
    await page.keyboard.press("Enter");
    await expect(frame(page, "second.webp")).toHaveAttribute("data-status", "processing");
    await tabTo(page, "Cancel");
    await page.keyboard.press("Enter");
    await expect(frame(page, "second.webp")).toHaveAttribute("data-status", "staged");
    // Cancel's place is taken by Download ZIP, and focus stays with it.
    await expect(toolbar(page).getByRole("button", { name: "Download ZIP" })).toBeFocused();
    gate.release();
    await tabTo(page, "Compress 2", "Shift+Tab");
    await page.keyboard.press("Space");
    await settled(page, 3);
    await expect(queue(page).locator('li[data-status="done"]')).toHaveCount(3);
    // The Compress button leaves a moment after the batch. Its focus must not leave with it.
    await expect(compressButton(page)).toHaveCount(0, { timeout: 10_000 });
    await expect(toolbar(page).getByRole("button", { name: "Download ZIP" })).toBeFocused();
    await expectRing(page, "Download ZIP");

    await tabTo(page, "Download first.jpg", "Shift+Tab");
    const [single] = await Promise.all([page.waitForEvent("download"), page.keyboard.press("Enter")]);
    expect(single.suggestedFilename()).toBe("first.jpg");

    await tabTo(page, "Download ZIP");
    const [zip] = await Promise.all([page.waitForEvent("download"), page.keyboard.press("Enter")]);
    expect(zip.suggestedFilename()).toBe("zerobytemode-images.zip");

    await tabTo(page, "Preview first.jpg", "Shift+Tab");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("slider", { name: "Compare original and compressed" })).toHaveAttribute("aria-valuenow", "52");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Preview first.jpg" })).toBeFocused();

    await tabTo(page, "Remove third.png");
    await page.keyboard.press("Enter");
    await expect(frames(page)).toHaveCount(2);

    await tabTo(page, "Full benchmark results");
    await page.keyboard.press("Enter");
    const table = page.getByRole("group", { name: "Benchmark table" });
    await expect(table).toBeVisible();

    await tabTo(page, "Download ZIP", "Shift+Tab");
    await page.keyboard.press("ArrowRight");
    await expect(toolbar(page).getByRole("button", { name: "Clear" })).toBeFocused();
    await expectRing(page, "Clear");
    await page.keyboard.press("Enter");
    await expect(queue(page)).toHaveCount(0);
  });
});

/** Note every size the thumbnails' latent canvases are drawn at, and any view transition. */
async function watchMotion(page: Page) {
  await page.addInitScript(() => {
    const widths: number[] = [];
    let transitions = 0;
    Object.defineProperties(window, {
      __widths: { value: widths },
      __transitions: { get: () => transitions },
    });
    const start = document.startViewTransition?.bind(document);
    if (start) {
      document.startViewTransition = ((update: ViewTransitionUpdateCallback) => {
        transitions += 1;
        return start(update);
      }) as typeof document.startViewTransition;
    }
    new MutationObserver((changes) => {
      for (const change of changes) {
        const target = change.target as Element;
        if (target instanceof HTMLCanvasElement && target.closest("li")) widths.push(target.width);
      }
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ["width"] });
  });
}

/** CSS and Web Animations still moving for longer than a blink. */
const moving = (page: Page) =>
  page.evaluate(() =>
    document
      .getAnimations()
      .filter((animation) => {
        const timing = animation.effect!.getComputedTiming();
        return animation.playState === "running" && Number(timing.activeDuration) > 20;
      })
      .map((animation) => (animation as CSSAnimation).animationName ?? "animation"),
  );

async function develop(page: Page) {
  await watchMotion(page);
  await openApp(page);
  await choose(page, [await jpeg("film.jpg", photo(400, 300, 41), 100)]);
  await compress(page);
  await expect(frame(page, "film.jpg").locator("[data-developed]")).toHaveCount(1);
  return page.evaluate(() => {
    const seen = window as unknown as { __widths: number[]; __transitions: number };
    return { widths: [...new Set(seen.__widths)], transitions: seen.__transitions };
  });
}

test.describe("J13 motion", () => {
  test("J13: with motion allowed the frame develops in steps (the control for the test below)", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const { widths } = await develop(page);
    expect(widths.length, `canvas widths ${widths}`).toBeGreaterThan(1);
  });

  test("J13: reduced motion swaps straight to the result, with no transitions", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const { widths, transitions } = await develop(page);
    expect(widths.length, `canvas widths ${widths}`).toBe(1);
    expect(transitions).toBe(0);
    expect(await moving(page)).toEqual([]);

    await page.getByRole("button", { name: "Preview film.jpg" }).click();
    expect(await moving(page)).toEqual([]);
    const slow = await page.evaluate(() =>
      Array.from(document.querySelectorAll("*"))
        .filter((element) => {
          const style = getComputedStyle(element);
          const longest = (value: string) => Math.max(...value.split(",").map(parseFloat));
          return longest(style.transitionDuration) > 0.02 || longest(style.animationDuration) > 0.02;
        })
        .map((element) => element.tagName),
    );
    expect(slow).toEqual([]);
  });
});

test.describe("J16 contrast", { tag: "@responsive" }, () => {
  test("J16: every text meets AA, over glass included, empty, full and in the dialog", async ({ page }) => {
    await openApp(page);
    // Make sure the glass is what is being measured, not its fallback.
    await expect(picker(page)).toHaveAttribute("data-glass-ready", /.*/);
    await expectReadable(page, "empty");

    await fill(page);
    await page.locator("summary").click();
    await expectReadable(page, "with results");

    await page.getByRole("button", { name: "Preview interface.png" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.getByRole("dialog").evaluate((element) => Promise.all(element.getAnimations().map((a) => a.finished)));
    await expectReadable(page, "preview dialog", "dialog");
  });
});

test.describe("J14 without WebGL2", { tag: "@responsive" }, () => {
  test("J14: every glass control falls back to CSS, stays readable and does its job", async ({ page }) => {
    await page.addInitScript(() => {
      for (const prototype of [HTMLCanvasElement.prototype, OffscreenCanvas.prototype]) {
        const original = prototype.getContext;
        Object.defineProperty(prototype, "getContext", {
          value(this: unknown, kind: string, ...rest: unknown[]) {
            return kind === "webgl2" ? null : (original as (...args: unknown[]) => unknown).call(this, kind, ...rest);
          },
        });
      }
    });
    await openApp(page);
    expect(await page.evaluate(() => document.createElement("canvas").getContext("webgl2"))).toBeNull();

    /** Each glass host has something of its own behind its label. */
    const bare = () =>
      page.evaluate(() =>
        Array.from(document.querySelectorAll<HTMLElement>('button[data-glass-host], [role="toolbar"] button, [role="radiogroup"]'))
          .filter((element) => element.checkVisibility())
          .filter((element) => {
            const painted = (node: Element | null): boolean => {
              if (!node || node === document.body) return false;
              const style = getComputedStyle(node);
              if (style.backgroundColor !== "rgba(0, 0, 0, 0)" || style.backgroundImage !== "none") return true;
              // Toolbar items sit on their group's fill.
              return node.getAttribute("role") === "toolbar" ? false : node.closest('[role="toolbar"]') ? painted(node.parentElement) : false;
            };
            return !painted(element);
          })
          .map((element) => element.textContent),
      );

    expect(await bare()).toEqual([]);
    await expectReadable(page, "empty, no WebGL2");

    await fill(page);
    expect(await bare()).toEqual([]);
    await expect(page.locator("[data-glass-ready]")).toHaveCount(0);
    await expectReadable(page, "with results, no WebGL2");

    // Fully functional: preset, compress, compare, save both ways, clear.
    await page.getByRole("button", { name: "Remove damaged.png" }).click();
    const zip = await save(page, toolbar(page).getByRole("button", { name: "Download ZIP" }));
    expect(Object.keys((await JSZip.loadAsync(zip.bytes)).files)).toHaveLength(6);
    const one = await save(page, page.getByRole("button", { name: "Download interface.png" }));
    expect(magicType(one.bytes)).toBe("image/png");
    await page.getByRole("button", { name: "Preview interface.png" }).click();
    const slider = page.getByRole("slider", { name: "Compare original and compressed" });
    await slider.press("ArrowRight");
    await expect(slider).toHaveAttribute("aria-valuenow", "52");
    await page.keyboard.press("Escape");
    await clear(page);
    const settings = page.getByRole("radiogroup", { name: "Quality preset" });
    await settings.getByRole("radio", { name: "Small" }).click();
    await expect(page.locator('output[for="quality"]')).toHaveText("60");
    await choose(page, [await jpeg("after.jpg")]);
    await compress(page);
    await expect(frame(page, "after.jpg")).toHaveAttribute("data-status", "done");
  });
});
