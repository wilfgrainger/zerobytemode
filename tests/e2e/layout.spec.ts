/** Journey 15: the four sizes, empty and full. Chromium's viewport projects run this once each. */
import { choose, expect, frames, openApp, openSettings, picker, queue, scrolled, test, toolbar } from "./support/app";
import { png } from "./support/images";
import { smallText } from "./support/measure";
import { fill } from "./support/states";
import type { Page } from "@playwright/test";

/** Anything with words or a job that pokes past either side of the screen. */
const overflowing = (page: Page) =>
  page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const found = Array.from(document.querySelectorAll<HTMLElement>("body *"))
      .filter((element) => {
        const speaks = Array.from(element.childNodes).some((node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim());
        if (!speaks && !element.matches("a, button, input, select, summary, img")) return false;
        if (!element.checkVisibility()) return false;
        // Inside something that scrolls or clips sideways, the container is what has to fit.
        for (let node = element.parentElement; node && node.tagName !== "MAIN" && node !== document.body; node = node.parentElement) {
          if (getComputedStyle(node).overflowX !== "visible") return false;
        }
        const box = element.getBoundingClientRect();
        return box.width > 1 && (box.left < -0.5 || box.right > width + 0.5);
      })
      .map((element) => `${element.tagName} ${(element.textContent ?? "").trim().slice(0, 30)}`);
    return { scroll: document.documentElement.scrollWidth - width, found };
  });

/** Controls smaller than 44 by 44 pixels. */
const smallTargets = (page: Page, root = "body") =>
  page.evaluate((root) => {
    const controls = 'a[href], button, input, select, summary, [role="button"], [role="radio"], [role="slider"], [tabindex="0"]';
    return Array.from(document.querySelector(root)!.querySelectorAll<HTMLElement>(controls))
      .filter((element) => {
        if (!element.checkVisibility() || element.closest("[inert]")) return false;
        const box = element.getBoundingClientRect();
        // The file input and other screen-reader-only controls are one pixel and not targets.
        return box.width > 1 && box.height > 1 && (box.width < 43.5 || box.height < 43.5);
      })
      .map((element) => {
        const box = element.getBoundingClientRect();
        return `${element.getAttribute("aria-label") ?? element.textContent?.trim()} ${Math.round(box.width)}x${Math.round(box.height)}`;
      });
  }, root);

async function expectSound(page: Page, state: string) {
  expect(await overflowing(page), `${state}: horizontal overflow`).toEqual({ scroll: 0, found: [] });
  expect(await smallText(page), `${state}: text under 12px`).toEqual([]);
  expect(await smallTargets(page), `${state}: targets under 44px`).toEqual([]);
}

async function expectPickerAboveFold(page: Page) {
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  const box = (await page.getByRole("button", { name: "Choose images" }).boundingBox())!;
  const view = page.viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(view.width);
  expect(box.y + box.height, "Choose images is fully visible without scrolling").toBeLessThanOrEqual(view.height);
}

/** What the dock is painted over, if the focused control is one of them. */
const coveredByDock = (page: Page) =>
  page.evaluate(() => {
    const element = document.activeElement as HTMLElement;
    const dock = document.querySelector(".dock");
    if (!dock || element === document.body || dock.contains(element) || element.closest("dialog")) return null;
    const box = element.getBoundingClientRect();
    const hit = Array.from(dock.children).some((child) => {
      const bar = child.getBoundingClientRect();
      return box.left < bar.right && box.right > bar.left && box.top < bar.bottom - 1 && box.bottom > bar.top + 1;
    });
    return hit ? element.getAttribute("aria-label") ?? element.textContent!.trim() : null;
  });

test.describe("J15 layout", { tag: "@responsive" }, () => {
  test("J15: empty, the page fits, reads and can be touched, with the picker above the fold", async ({ page }, info) => {
    await openApp(page);
    await expectPickerAboveFold(page);
    await expectSound(page, "empty");
    await page.screenshot({ path: info.outputPath("empty.png"), fullPage: true });
    await page.locator("summary").click();
    await expectSound(page, "empty, benchmarks open");
  });

  test("J15: with results, the page still fits and the dock never covers focus or the last frame", async ({ page }, info) => {
    // Instant scrolling: where things come to rest is what is under test.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openApp(page);
    await choose(page, [png("first.png")]);
    // Once files are queued the picker is one row, still in view.
    await expect(picker(page)).toBeInViewport({ ratio: 1 });
    await page.getByRole("button", { name: "Remove first.png" }).click();

    await fill(page);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await openSettings(page);
    await expectSound(page, "six results");
    await page.screenshot({ path: info.outputPath("results.png"), fullPage: true });

    // Forwards and then backwards through every control on the page.
    await page.mouse.click(2, 2);
    const controls = await page.locator("a[href], button, input:not([type=file]), select, summary, [tabindex='0']").count();
    for (const key of ["Tab", "Shift+Tab"]) {
      const covered: string[] = [];
      for (let step = 0; step < controls; step += 1) {
        await page.keyboard.press(key);
        await scrolled(page);
        const name = await coveredByDock(page);
        if (name) covered.push(name);
      }
      expect(covered, `${key}: focused controls under the dock`).toEqual([]);
    }

    // At rest the dock sits below the last frame, not on it.
    await page.locator(".film").evaluate((film) => {
      window.scrollBy({ top: film.getBoundingClientRect().bottom - window.innerHeight / 2, behavior: "instant" });
    });
    const last = (await frames(page).last().boundingBox())!;
    const bar = (await toolbar(page).boundingBox())!;
    expect(last.y + last.height).toBeLessThanOrEqual(bar.y + 0.5);
    await expect(queue(page).getByRole("listitem").last().getByRole("button", { name: /^Remove/ })).toBeInViewport({ ratio: 1 });

    await page.getByRole("button", { name: "Preview interface.png" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.evaluate((element) => Promise.all(element.getAnimations().map((a) => a.finished)));
    expect(await smallTargets(page, "dialog"), "dialog: targets under 44px").toEqual([]);
    expect(await smallText(page, "dialog"), "dialog: text under 12px").toEqual([]);
    const box = (await dialog.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width + 0.5);
  });
});
