/** Journeys 7, 8 and 10: what is saved, what goes in the ZIP, and results that do not shrink. */
import JSZip from "jszip";
import {
  bytesOut,
  choose,
  clear,
  compress,
  compressButton,
  decode,
  downloadOf,
  expect,
  frame,
  frames,
  openApp,
  queue,
  save,
  setOptions,
  settled,
  spyOnWorker,
  test,
  toolbar,
  workerReplies,
} from "./support/app";
import { corruptPng, flatPng, jpeg, magicType, optimalPng, photo, png, webp } from "./support/images";
import type { Page } from "@playwright/test";

/** The byte count as the film edge prints it. */
function printed(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

test.describe("J7 single download", { tag: ["@responsive", "@core"] }, () => {
  test("J7: keeps the base name, takes the new extension and saves exactly the reported bytes", async ({ page }) => {
    await spyOnWorker(page);
    await openApp(page);
    const cases = [
      { file: png("Holiday photo.v2.PNG", photo(300, 200, 11)), saved: "Holiday photo.v2.png", type: "image/png" },
      { file: await jpeg("IMG_0001.jpeg", photo(300, 200, 12), 100), saved: "IMG_0001.jpg", type: "image/jpeg" },
      { file: await webp("scan 2.5.webp", photo(300, 200, 13), 100), saved: "scan 2.5.webp", type: "image/webp" },
    ];
    await choose(page, cases.map((entry) => entry.file));
    await compress(page);

    for (const { file, saved: name, type } of cases) {
      const item = frame(page, file.name);
      const saved = await downloadOf(page, item);
      expect(saved.name).toBe(name);
      expect(magicType(saved.bytes)).toBe(type);
      expect(await decode(page, saved.bytes, type)).toEqual({ width: 300, height: 200 });
      const reply = (await workerReplies(page)).find((entry) => entry.name === file.name)!;
      expect(saved.bytes.length).toBe(reply.size);
      expect(saved.bytes.length).toBe(await bytesOut(item));
      expect(saved.bytes.length).toBeLessThan(file.buffer.length);
      if (type === "image/webp") await expect(item).toHaveAttribute("data-engine", "webp");
      await expect(item).toContainText(printed(file.buffer.length));
      await expect(item).toContainText(printed(saved.bytes.length));
    }

    // Converting changes the extension and nothing else about the name.
    await clear(page);
    await setOptions(page, { format: "image/webp" });
    await choose(page, [cases[0].file]);
    await compress(page);
    const converted = await downloadOf(page, frame(page, cases[0].file.name));
    expect(converted.name).toBe("Holiday photo.v2.webp");
    expect(magicType(converted.bytes)).toBe("image/webp");
  });
});

async function downloadZip(page: Page) {
  const saved = await save(page, toolbar(page).getByRole("button", { name: "Download ZIP" }));
  expect(saved.name).toBe("zerobytemode-images.zip");
  expect(saved.bytes.subarray(0, 4).toString("latin1")).toBe("PK\u0003\u0004");
  const archive = await JSZip.loadAsync(saved.bytes, { checkCRC32: true });
  const entries = [];
  for (const entry of Object.values(archive.files)) {
    expect(entry.dir).toBe(false);
    entries.push({ name: entry.name, bytes: await entry.async("nodebuffer") });
  }
  return entries;
}

test.describe("J8 ZIP", { tag: ["@responsive", "@core"] }, () => {
  test("J8: one entry per finished frame, with deduplicated names and the frames' own bytes", async ({ page }) => {
    await openApp(page);
    await setOptions(page, { format: "image/webp" });
    // Four files that all want to be called photo.webp, and one that fails.
    const files = [
      await jpeg("photo.jpg", photo(200, 150, 21), 100),
      png("photo.png", photo(200, 150, 22)),
      await jpeg("photo.jpg", photo(200, 150, 23), 100),
      png("PHOTO.png", photo(200, 150, 24)),
      corruptPng("broken.png"),
      png("diagram.png", photo(200, 150, 25)),
    ];
    await choose(page, files);
    await expect(toolbar(page).getByRole("button", { name: "Download ZIP" })).toBeDisabled();
    await compressButton(page).click();
    await settled(page, files.length);
    await expect(queue(page).locator('li[data-status="done"]')).toHaveCount(5);

    const rows = [];
    for (const item of await queue(page).locator('li[data-status="done"]').all()) {
      const saved = await downloadOf(page, item);
      expect(saved.bytes.length).toBe(await bytesOut(item));
      rows.push(saved);
    }

    const entries = await downloadZip(page);
    expect(entries.map((entry) => entry.name)).toEqual([
      "photo.webp",
      "photo-2.webp",
      "photo-3.webp",
      "PHOTO-4.webp",
      "diagram.webp",
    ]);
    for (const [index, entry] of entries.entries()) {
      expect(entry.bytes.length, entry.name).toBe(rows[index].bytes.length);
      expect(entry.bytes.equals(rows[index].bytes), entry.name).toBe(true);
      expect(magicType(entry.bytes), entry.name).toBe("image/webp");
      expect(await decode(page, entry.bytes, "image/webp")).toEqual({ width: 200, height: 150 });
    }
    // Distinct sources, distinct bytes: no entry was written twice over another.
    expect(new Set(entries.map((entry) => entry.bytes.toString("base64"))).size).toBe(5);
  });

  test("J8: a mixed batch keeps each file's own format inside the archive", async ({ page }) => {
    await openApp(page);
    await choose(page, [await jpeg("one.jpg"), png("two.png"), await webp("three.webp", photo(), 100)]);
    await compress(page);
    await expect(frames(page)).toHaveCount(3);
    const entries = await downloadZip(page);
    expect(entries.map((entry) => [entry.name, magicType(entry.bytes)])).toEqual([
      ["one.jpg", "image/jpeg"],
      ["two.png", "image/png"],
      ["three.webp", "image/webp"],
    ]);
    for (const [index, entry] of entries.entries()) {
      expect(entry.bytes.length).toBe(await bytesOut(frames(page).nth(index)));
    }
  });
});

/** No frame and no dock may ever claim a negative saving or a negative growth. */
async function expectNoNegativeFigures(page: Page) {
  const words = await page.locator("#compressor").innerText();
  expect(words).not.toMatch(/(Saved|Grew by)\s*[-−]/);
  expect(words).not.toMatch(/[-−]\d+(\.\d+)?%\s*(larger|saved)|grew\s*[-−]|[-−]\d+(\.\d+)?\s*(B|KB|MB)\b/i);
}

test.describe("J10 results that do not shrink", { tag: "@responsive" }, () => {
  test("J10: an already-optimal file keeps its original bytes and name", async ({ page }) => {
    await openApp(page);
    const files = [optimalPng("dot.png"), await jpeg("squeezed.jpg", photo(240, 180, 31), 20)];
    await choose(page, files);
    await compress(page);

    for (const file of files) {
      const item = frame(page, file.name);
      await expect(item).toHaveAttribute("data-status", "done");
      await expect(item).toHaveAttribute("data-engine", "original-retained");
      await expect(item.locator("[data-engine-label]")).toHaveText("original kept");
      await expect(item.locator("[data-grease-ring]")).toHaveCount(0);
      await expect(item).not.toHaveAttribute("data-winner");
      await expect(item).toContainText(/original(,)? (bytes|so it is kept)|Neither beat your original/i);
      const saved = await downloadOf(page, item);
      expect(saved.name).toBe(file.name);
      expect(saved.bytes.equals(file.buffer)).toBe(true);
    }
    await expect(toolbar(page)).toContainText(/Saved\s*0 B/);
    await expectNoNegativeFigures(page);
  });

  test("J10: a conversion that grows says so, never as a saving", async ({ page }) => {
    await openApp(page);
    await setOptions(page, { format: "image/png" });
    const source = await jpeg("lean.jpg", photo(240, 180, 32), 40);
    await choose(page, [source]);
    await compress(page);

    const item = frame(page, source.name);
    const saved = await downloadOf(page, item);
    expect(saved.name).toBe("lean.png");
    expect(magicType(saved.bytes)).toBe("image/png");
    expect(saved.bytes.length).toBeGreaterThan(source.buffer.length);
    const percent = Math.round((saved.bytes.length / source.buffer.length - 1) * 100);
    await expect(item).toContainText(`grew ${percent}%`);
    await expect(item).toContainText("Larger than the original.");
    await expect(item).not.toContainText("smaller than the original");
    await expect(item).not.toHaveAttribute("data-winner");
    await expect(toolbar(page)).toContainText(`Grew by ${printed(saved.bytes.length - source.buffer.length)}`);
    await expect(page.getByText(/Together these outputs grew\./)).toBeVisible();
    await expectNoNegativeFigures(page);
  });
});

test.describe("J10 AVIF above its 40 megapixel limit", () => {
  // 40,008,000 pixels: one row over the limit of the AVIF encoder, well inside the app's own.
  const huge = () => flatPng("huge.png", 8000, 5001);

  test("J10: the frame says AVIF is limited to 40 MP and that WebP was written instead", async ({ page }) => {
    test.slow();
    await openApp(page);
    await setOptions(page, { format: "image/avif" });
    await choose(page, [huge()]);
    await compress(page);

    const item = frame(page, "huge.png");
    await expect(item).toHaveAttribute("data-status", "done");
    await expect(item).toContainText("AVIF is limited to 40 MP in this build, so WebP was written instead.");
    const saved = await downloadOf(page, item);
    expect(saved.name).toBe("huge.webp");
    expect(magicType(saved.bytes)).toBe("image/webp");
    expect(await decode(page, saved.bytes, "image/webp")).toEqual({ width: 8000, height: 5001 });
  });

  test("J10: Browser native AVIF for the same image fails and names the limit", async ({ page }) => {
    test.slow();
    await openApp(page);
    await setOptions(page, { engine: "browser", format: "image/avif" });
    await choose(page, [huge()]);
    await compress(page);

    const item = frame(page, "huge.png");
    await expect(item).toHaveAttribute("data-status", "error");
    await expect(item).toContainText("AVIF is limited to 40 MP in this build (this image is 8000×5001). Choose another format.");
    await expect(item.getByRole("button", { name: /^Download/ })).toHaveCount(0);
  });
});
