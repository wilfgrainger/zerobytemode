/** Journey 6: the before and after dialog. */
import { choose, compress, expect, frame, openApp, test } from "./support/app";
import { jpeg, photo, png } from "./support/images";
import type { Page } from "@playwright/test";

const slider = (page: Page) => page.getByRole("slider", { name: "Compare original and compressed" });

/** The share of the picture, from the left, that shows the original. */
async function split(page: Page, value: number) {
  await expect(slider(page)).toHaveAttribute("aria-valuenow", String(value));
  await expect(slider(page)).toHaveAttribute("aria-valuetext", `${value}% original, ${100 - value}% compressed`);
  const clip = await page
    .getByRole("img", { name: /^Compressed / })
    .evaluate((image) => image.parentElement!.style.clipPath);
  expect(clip).toBe(value === 0 ? "inset(0px 0px 0px 0%)" : `inset(0px 0px 0px ${value}%)`);
}

test.describe("J6 preview", { tag: "@responsive" }, () => {
  test("J6: the dialog compares original and result by drag and keys, and hands focus back", async ({ page, hasTouch }) => {
    await openApp(page);
    await choose(page, [await jpeg("harbour.jpg", photo(480, 360, 6), 100), png("other.png")]);
    await compress(page);

    const opener = page.getByRole("button", { name: "Preview harbour.jpg" });
    await opener.focus();
    await page.keyboard.press("Enter");

    const dialog = page.getByRole("dialog", { name: "harbour.jpg", exact: true });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Close" })).toBeFocused();
    await expect(dialog).toContainText(/to [\d.]+ (B|KB|MB), \d+% smaller/);
    for (const name of ["Original harbour.jpg", "Compressed harbour.jpg"]) {
      await expect
        .poll(() => dialog.getByRole("img", { name }).evaluate((image) => (image as HTMLImageElement).naturalWidth))
        .toBe(480);
    }

    await split(page, 50);
    const stage = dialog.getByRole("img", { name: "Original harbour.jpg" }).locator("..");
    // The dialog slides in: measure once it has stopped.
    await dialog.evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)));
    const box = (await stage.boundingBox())!;
    const handle = (await slider(page).boundingBox())!;
    expect(Math.min(handle.width, handle.height)).toBeGreaterThanOrEqual(44);
    const from = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
    const to = { x: box.x + box.width * 0.8, y: from.y };

    if (hasTouch) {
      const touch = await page.context().newCDPSession(page);
      await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
      for (let step = 1; step <= 5; step += 1) {
        const x = from.x + ((to.x - from.x) * step) / 5;
        await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: from.y }] });
      }
      await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } else {
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 5 });
      await page.mouse.up();
    }
    await split(page, 80);

    await slider(page).focus();
    await page.keyboard.press("ArrowLeft");
    await split(page, 78);
    await page.keyboard.press("Shift+ArrowLeft");
    await split(page, 68);
    await page.keyboard.press("ArrowUp");
    await split(page, 70);
    await page.keyboard.press("ArrowDown");
    await split(page, 68);
    await page.keyboard.press("Home");
    await split(page, 0);
    await page.keyboard.press("ArrowLeft");
    await split(page, 0);
    await page.keyboard.press("End");
    await split(page, 100);
    await page.keyboard.press("ArrowRight");
    await split(page, 100);

    // Tab stays inside the dialog, in both directions.
    for (const key of ["Tab", "Tab", "Tab", "Shift+Tab", "Shift+Tab", "Shift+Tab"]) {
      await page.keyboard.press(key);
      expect(await dialog.evaluate((element) => element.contains(document.activeElement)), key).toBe(true);
    }

    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();

    // The Close button does the same.
    await opener.click();
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(opener).toBeFocused();
  });

  test("J6: before compression the dialog shows the original only", async ({ page }) => {
    await openApp(page);
    await choose(page, [png("fresh.png")]);
    await frame(page, "fresh.png").getByRole("button", { name: "Preview fresh.png" }).click();
    const dialog = page.getByRole("dialog", { name: "fresh.png" });
    await expect(dialog).toContainText("not compressed yet");
    await expect(dialog.getByRole("img", { name: "Original fresh.png" })).toBeVisible();
    await expect(dialog.getByRole("slider")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  });
});
