/** Journeys 4 and 5: presets and the settings lock; cancel, remove and clear. */
import {
  choose,
  clear,
  compress,
  compressButton,
  downloadOf,
  expect,
  frame,
  frames,
  hold,
  notice,
  openApp,
  openSettings,
  picker,
  queue,
  save,
  setOptions,
  settled,
  test,
  toolbar,
} from "./support/app";
import { jpeg, magicType, photo, png, webp } from "./support/images";
import JSZip from "jszip";
import type { Page } from "@playwright/test";

const PRESETS = [
  { name: "Small", quality: "60" },
  { name: "Balanced", quality: "82" },
  { name: "Best", quality: "92" },
];

async function pickPreset(page: Page, preset: (typeof PRESETS)[number]) {
  await openSettings(page);
  const radio = page.getByRole("radiogroup", { name: "Quality preset" }).getByRole("radio", { name: preset.name });
  await radio.click();
  await expect(radio).toBeChecked();
  await expect(page.getByRole("slider", { name: "Quality" })).toHaveValue(preset.quality);
  await expect(page.locator('output[for="quality"]')).toHaveText(preset.quality);
}

test.describe("J4 presets", () => {
  for (const format of ["image/jpeg", "image/webp", "image/avif"] as const) {
    test(`J4: Small, Balanced and Best make ${format.slice(6).toUpperCase()} of increasing size from one photo`, async ({ page }) => {
      await openApp(page);
      await setOptions(page, { format });
      const source = await jpeg("subject.jpg", photo(400, 300, 9), 100);
      const sizes: number[] = [];
      for (const preset of PRESETS) {
        await pickPreset(page, preset);
        await choose(page, [source]);
        await compress(page);
        const saved = await downloadOf(page, frame(page, source.name));
        expect(magicType(saved.bytes)).toBe(format);
        sizes.push(saved.bytes.length);
        await clear(page);
      }
      expect(sizes[0], `sizes ${sizes.join(", ")}`).toBeLessThan(sizes[1]);
      expect(sizes[1], `sizes ${sizes.join(", ")}`).toBeLessThan(sizes[2]);
    });
  }

  test("J4: the slider moves the quality readout and releases the preset", async ({ page }) => {
    await openApp(page);
    await page.getByRole("slider", { name: "Quality" }).fill("37");
    await expect(page.locator('output[for="quality"]')).toHaveText("37");
    await expect(page.getByRole("radiogroup", { name: "Quality preset" }).getByRole("radio", { checked: true })).toHaveCount(0);
  });

  test("J4: settings are locked during a batch and in-flight results keep the settings they started with", async ({ page, context }) => {
    const files = [await jpeg("first.jpg", photo(320, 240, 2)), await webp("second.webp", photo(320, 240, 3))];

    // What these files come out as at Balanced, with nothing touching the settings.
    const control = await context.newPage();
    await openApp(control);
    await choose(control, files);
    await compress(control);
    const expected = [];
    for (const file of files) expected.push((await downloadOf(control, frame(control, file.name))).bytes);
    await control.close();

    const gate = await hold(page, /zbm_webp_bg[^/]*\.wasm$/);
    await openApp(page);
    await choose(page, files);
    await compressButton(page).click();
    await expect(frame(page, "second.webp")).toHaveAttribute("data-status", "processing");

    await openSettings(page);
    await expect(page.getByText("Settings are locked while this batch runs.")).toBeVisible();
    await expect(page.getByRole("slider", { name: "Quality" })).toBeDisabled();
    await expect(page.getByRole("combobox", { name: "Format" })).toBeDisabled();
    await expect(page.getByRole("combobox", { name: "Engine" })).toBeDisabled();
    const presets = page.getByRole("radiogroup", { name: "Quality preset" });
    await presets.getByRole("radio", { name: "Small" }).click({ force: true });
    await presets.getByRole("radio", { name: "Balanced" }).press("ArrowLeft");
    await expect(page.locator('output[for="quality"]')).toHaveText("82");
    await expect(presets.getByRole("radio", { name: "Balanced" })).toBeChecked();

    // A file added now waits for the next batch.
    await choose(page, [png("late.png")]);
    await expect(frame(page, "late.png")).toHaveAttribute("data-status", "staged");

    gate.release();
    await settled(page, 2);
    for (const [index, file] of files.entries()) {
      const saved = await downloadOf(page, frame(page, file.name));
      expect(saved.bytes.equals(expected[index]), `${file.name} at the settings the batch began with`).toBe(true);
    }
    await expect(frame(page, "late.png")).toHaveAttribute("data-status", "staged");
    await expect(page.getByRole("slider", { name: "Quality" })).toBeEnabled();
    await expect(compressButton(page)).toHaveAccessibleName("Compress 1");
  });
});

async function zipNames(page: Page) {
  const saved = await save(page, toolbar(page).getByRole("button", { name: "Download ZIP" }));
  return Object.keys((await JSZip.loadAsync(saved.bytes)).files);
}

test.describe("J5 cancel, remove and clear", { tag: "@responsive" }, () => {
  test("J5: cancel keeps finished results, marks the rest cancelled, and the next batch works", async ({ page }) => {
    const gate = await hold(page, /zbm_webp_bg[^/]*\.wasm$/);
    await openApp(page);
    await choose(page, [await jpeg("done.jpg"), await webp("stuck.webp"), png("waiting.png")]);
    await compressButton(page).click();
    await expect(frame(page, "done.jpg")).toHaveAttribute("data-status", "done");
    await expect(frame(page, "stuck.webp")).toHaveAttribute("data-status", "processing");
    await expect(frame(page, "waiting.png")).toHaveAttribute("data-status", "pending");
    await expect(frame(page, "stuck.webp").getByRole("button", { name: "Remove stuck.webp" })).toBeDisabled();
    await expect(toolbar(page).getByRole("button", { name: "Download ZIP" })).toHaveCount(0);
    const before = await downloadOf(page, frame(page, "done.jpg"));

    await toolbar(page).getByRole("button", { name: "Cancel" }).click();

    await expect(notice(page)).toHaveText("Batch cancelled. Your files remain in the local queue.");
    await expect(frame(page, "done.jpg")).toHaveAttribute("data-status", "done");
    expect((await downloadOf(page, frame(page, "done.jpg"))).bytes.equals(before.bytes)).toBe(true);
    for (const name of ["stuck.webp", "waiting.png"]) {
      await expect(frame(page, name)).toHaveAttribute("data-status", "staged");
      await expect(frame(page, name).getByText("Cancelled")).toBeVisible();
      await expect(frame(page, name).getByRole("button", { name: /^Download/ })).toHaveCount(0);
    }
    await expect(toolbar(page).getByRole("button", { name: "Cancel" })).toHaveCount(0);
    expect(await zipNames(page)).toEqual(["done.jpg"]);
    await expect(compressButton(page)).toHaveAccessibleName("Compress 2");

    gate.release();
    await compressButton(page).click();
    await settled(page, 3);
    await expect(queue(page).locator('li[data-status="done"]')).toHaveCount(3);
    await expect(page.getByText("Cancelled")).toHaveCount(0);
    await expect(notice(page)).toHaveCount(0);
  });

  test("J5: Remove deletes one frame, finished or still waiting", async ({ page }) => {
    const gate = await hold(page, /zbm_jpeg_bg[^/]*\.wasm$/);
    await openApp(page);
    await choose(page, [png("a.png"), await jpeg("b.jpg"), png("c.png"), png("d.png")]);
    await compressButton(page).click();
    await expect(frame(page, "b.jpg")).toHaveAttribute("data-status", "processing");

    await page.getByRole("button", { name: "Remove c.png" }).click();
    await expect(frames(page)).toHaveCount(3);
    gate.release();
    await settled(page, 3);

    await page.getByRole("button", { name: "Remove b.jpg" }).click();
    await expect(frames(page)).toHaveCount(2);
    await expect(frame(page, "b.jpg")).toHaveCount(0);
    await expect(page.getByRole("status").filter({ hasText: "2 of 2 complete" })).toBeVisible();
    expect(await zipNames(page)).toEqual(["a.png", "d.png"]);

    await page.getByRole("button", { name: "Remove a.png" }).click();
    await page.getByRole("button", { name: "Remove d.png" }).click();
    await expect(queue(page)).toHaveCount(0);
    await expect(toolbar(page)).toHaveCount(0);
  });

  test("J5: Clear empties the strip and hides the dock, after results and during a batch", async ({ page }) => {
    const gate = await hold(page, /zbm_webp_bg[^/]*\.wasm$/);
    await openApp(page);
    const emptied = async () => {
      await expect(queue(page)).toHaveCount(0);
      await expect(toolbar(page)).toHaveCount(0);
      await expect(compressButton(page)).toHaveCount(0);
      await expect(page.getByRole("status").filter({ hasText: "No frames yet" })).toBeVisible();
      await expect(picker(page)).toHaveAccessibleName("Choose images");
    };

    await choose(page, [png("one.png")]);
    await compress(page);
    await clear(page);
    await emptied();

    await choose(page, [await webp("held.webp"), png("queued.png")]);
    await compressButton(page).click();
    await expect(frame(page, "held.webp")).toHaveAttribute("data-status", "processing");
    await clear(page);
    await emptied();
    gate.release();

    await choose(page, [await webp("after.webp")]);
    await compress(page);
    await expect(frame(page, "after.webp")).toHaveAttribute("data-status", "done");
  });
});
