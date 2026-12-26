/** Journeys 1, 2 and 9: getting files in, and refusing what is not an image. */
import {
  choose,
  clear,
  compress,
  compressButton,
  decode,
  downloadOf,
  expect,
  frame,
  frames,
  hold,
  notice,
  openApp,
  picker,
  queue,
  setOptions,
  settled,
  spyOnWorker,
  test,
  toolbar,
  workerReplies,
} from "./support/app";
import { avif, corruptPng, jpeg, magicType, photo, png, text, webp, type Fixture } from "./support/images";
import type { Page } from "@playwright/test";

test.describe("J1 picker", { tag: ["@responsive", "@core"] }, () => {
  test("J1: Choose images adds one named frame for each JPEG, PNG and WebP", async ({ page }) => {
    await openApp(page);
    await expect(page).toHaveTitle(/Open-source local image compressor/);
    await expect(page.getByRole("heading", { level: 1, name: /Compress images/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "Choose images" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Private by design" })).toBeVisible();
    await expect(page.getByText(/No account\. No paywall\. All unlocked/)).toBeVisible();
    await expect(page.getByRole("region", { name: "Why Rust" })).toBeVisible();
    await expect(page.getByLabel("Image files")).toHaveAttribute("accept", /\.avif.*image\/jpeg/);
    await expect(page.getByLabel("Image files")).toHaveAttribute("multiple", "");
    await expect(toolbar(page)).toHaveCount(0);

    const files = [await jpeg("one.jpg"), png("two.png"), await webp("three.webp")];
    await choose(page, files);

    await expect(frames(page)).toHaveCount(3);
    for (const [index, file] of files.entries()) {
      const item = frames(page).nth(index);
      await expect(item.getByText(file.name, { exact: true })).toBeVisible();
      await expect(item).toHaveAttribute("data-status", "staged");
      await expect(item).toHaveAttribute("data-bytes-in", String(file.buffer.length));
      await expect(item.getByRole("button", { name: `Preview ${file.name}`, exact: true })).toBeVisible();
      await expect(item.getByRole("button", { name: `Remove ${file.name}`, exact: true })).toBeVisible();
      await expect(item.getByRole("button", { name: /^Download/ })).toHaveCount(0);
    }
    await expect(page.getByRole("status").filter({ hasText: "0 of 3 complete" })).toBeVisible();
    await expect(compressButton(page)).toHaveAccessibleName("Compress 3");
    await expect(toolbar(page).getByRole("button", { name: "Download ZIP" })).toBeDisabled();
    await expect(toolbar(page).getByRole("button", { name: "Clear" })).toBeEnabled();

    // A second visit to the picker appends.
    await expect(picker(page)).toHaveAccessibleName("Add more images");
    await choose(page, [png("four.png")]);
    await expect(frames(page)).toHaveCount(4);
    await expect(compressButton(page)).toHaveAccessibleName("Compress 4");
  });
});

/** Fire a real drag sequence, or a paste, carrying these files at the given element. */
async function deliver(page: Page, selector: string, files: Fixture[], how: "drop" | "paste") {
  const transfer = await page.evaluateHandle(
    (items) => {
      const data = new DataTransfer();
      for (const item of items) {
        const bytes = Uint8Array.from(atob(item.base64), (char) => char.charCodeAt(0));
        data.items.add(new File([bytes], item.name, { type: item.mimeType }));
      }
      return data;
    },
    files.map((file) => ({ name: file.name, mimeType: file.mimeType, base64: file.buffer.toString("base64") })),
  );
  const target = page.locator(selector).first();
  if (how === "paste") {
    await target.evaluate((element, data) => {
      element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    }, transfer);
    return;
  }
  await target.dispatchEvent("dragenter", { dataTransfer: transfer });
  await target.dispatchEvent("dragover", { dataTransfer: transfer });
  await expect(page.getByText("Release to add")).toBeVisible();
  await target.dispatchEvent("drop", { dataTransfer: transfer });
  await expect(page.getByText("Release to add")).toHaveCount(0);
}

test.describe("J2 drag, drop and paste", () => {
  test("J2: dropping on the lightbox or the film, and pasting, all add frames", async ({ page }) => {
    await openApp(page);
    const url = page.url();

    await deliver(page, ".lightbox", [png("dropped.png"), await jpeg("dropped.jpg")], "drop");
    await expect(frames(page)).toHaveCount(2);
    await deliver(page, ".film", [await webp("on-the-film.webp")], "drop");
    await expect(frames(page)).toHaveCount(3);
    await deliver(page, "body", [png("pasted.png")], "paste");
    await expect(frames(page)).toHaveCount(4);
    await expect(frame(page, "pasted.png")).toBeVisible();

    // A dropped file that is not an image is named and not queued.
    await deliver(page, ".lightbox", [text("dropped.txt")], "drop");
    await expect(notice(page)).toContainText("Skipped unsupported file: dropped.txt.");
    await expect(frames(page)).toHaveCount(4);
    expect(page.url(), "a drop must not navigate away").toBe(url);
  });

  // A dragged picture is dropped on the page as a new file. Automation loses that file on the way,
  // so this holds the cause: a real mouse drag on a finished thumbnail starts no drag.
  test("J2: a finished thumbnail cannot be dragged back into the queue", async ({ page }) => {
    await openApp(page);
    await choose(page, [png("kept.png")]);
    await compress(page);
    const thumbnail = frame(page, "kept.png").getByRole("button", { name: "Preview kept.png" });
    await expect(thumbnail.locator("[data-developed]")).toHaveCount(1);
    await page.evaluate(() => {
      window.addEventListener("dragstart", () => document.body.setAttribute("data-dragged", ""));
    });

    // Let go below the picture and still inside the drop target.
    const box = (await thumbnail.boundingBox())!;
    const x = box.x + box.width / 2;
    await page.mouse.move(x, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(x, box.y + box.height + 40, { steps: 10 });
    await page.mouse.up();

    await expect(page.locator("body")).not.toHaveAttribute("data-dragged");
    await expect(frames(page)).toHaveCount(1);
  });

  test("J2: AVIF input is accepted, decoded and recompressed", async ({ page }) => {
    await openApp(page);
    const source = await avif("camera.avif", photo(200, 150, 5), 95);
    expect(magicType(source.buffer)).toBe("image/avif");

    await deliver(page, ".lightbox", [source], "drop");
    await expect(frame(page, "camera.avif")).toHaveAttribute("data-status", "staged");
    await setOptions(page, { quality: 45 });
    await compress(page);

    const item = frame(page, "camera.avif");
    await expect(item).toHaveAttribute("data-status", "done");
    await expect(item).toHaveAttribute("data-engine", "avif");
    const saved = await downloadOf(page, item);
    expect(saved.name).toBe("camera.avif");
    expect(magicType(saved.bytes)).toBe("image/avif");
    expect(saved.bytes.length).toBeLessThan(source.buffer.length);
    expect(await decode(page, saved.bytes, "image/avif")).toEqual({ width: 200, height: 150 });
  });
});

const rejections: Array<{ label: string; file: () => Fixture; message: string }> = [
  {
    label: "a text file",
    file: () => text("notes.txt"),
    message: "Skipped unsupported file: notes.txt. Use JPEG, PNG, WebP or AVIF.",
  },
  {
    label: "text renamed to .png",
    file: () => text("renamed.png", "image/png"),
    message: "Skipped renamed.png: the contents are not a JPEG, PNG, WebP or AVIF image.",
  },
  {
    label: "an empty file",
    file: () => ({ name: "empty.jpg", mimeType: "image/jpeg", buffer: Buffer.alloc(0) }),
    message: "Skipped empty file (0 bytes): empty.jpg.",
  },
  {
    label: "an SVG",
    file: () => ({ name: "vector.svg", mimeType: "image/svg+xml", buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') }),
    message: "Skipped unsupported file: vector.svg. Use JPEG, PNG, WebP or AVIF.",
  },
  {
    label: "a HEIC photo named .jpg",
    file: () => ({ name: "iphone.jpg", mimeType: "image/jpeg", buffer: Buffer.from("\0\0\0\x18ftypheic\0\0\0\0heicmif1", "latin1") }),
    message: "Skipped iphone.jpg: it is a HEIC/HEIF image. Use JPEG, PNG, WebP or AVIF.",
  },
];

test.describe("J9 errors", { tag: ["@responsive", "@core"] }, () => {
  test("J9: each bad file gets its own message by name, nothing is queued, and the app carries on", async ({ page }) => {
    await openApp(page);
    for (const rejection of rejections) {
      await choose(page, [rejection.file()]);
      await expect(notice(page), rejection.label).toHaveText(rejection.message);
      await expect(queue(page), rejection.label).toHaveCount(0);
      await expect(toolbar(page)).toHaveCount(0);
      await expect(page.getByRole("status").filter({ hasText: "No frames yet" })).toBeVisible();
    }

    // All at once, with one good file among them: only the good one is queued.
    await choose(page, [...rejections.map((rejection) => rejection.file()), png("good.png")]);
    await expect(frames(page)).toHaveCount(1);
    for (const name of ["notes.txt", "vector.svg", "renamed.png", "empty.jpg", "iphone.jpg"]) {
      await expect(notice(page)).toContainText(name);
    }
    await compress(page);
    await expect(frame(page, "good.png")).toHaveAttribute("data-status", "done");
    await expect(notice(page)).toHaveCount(0);
  });

  test("J9: a damaged image fails in its own frame and the rest of the batch finishes", async ({ page }) => {
    await spyOnWorker(page);
    await openApp(page);
    await choose(page, [await jpeg("before.jpg"), corruptPng("damaged.png"), png("after.png")]);
    await compressButton(page).click();
    await settled(page, 3);

    const damaged = frame(page, "damaged.png");
    await expect(damaged).toHaveAttribute("data-status", "error");
    // The wording is the browser's own, so hold the frame to whatever the worker reported.
    const reply = (await workerReplies(page)).find((entry) => entry.name === "damaged.png")!;
    expect(reply.success).toBe(false);
    expect(reply.error).toBeTruthy();
    await expect(damaged.getByText(reply.error!)).toBeVisible();
    await expect(damaged.getByRole("button", { name: /^Download/ })).toHaveCount(0);
    await expect(frame(page, "before.jpg")).toHaveAttribute("data-status", "done");
    await expect(frame(page, "after.png")).toHaveAttribute("data-status", "done");
    await expect(page.getByRole("status").filter({ hasText: "2 of 3 complete" })).toBeVisible();

    await clear(page);
    await choose(page, [png("again.png")]);
    await compress(page);
    await expect(frame(page, "again.png")).toHaveAttribute("data-status", "done");
  });
});

test.describe("J1 queued state", () => {
  test("J1: a held codec shows the frame waiting and encoding", async ({ page }) => {
    const gate = await hold(page, /zbm_jpeg_bg[^/]*\.wasm$/);
    await openApp(page);
    await choose(page, [await jpeg("first.jpg"), await jpeg("second.jpg")]);
    await compressButton(page).click();
    await expect(frame(page, "first.jpg")).toHaveAttribute("data-status", "processing");
    await expect(frame(page, "second.jpg")).toHaveAttribute("data-status", "pending");
    await expect(frame(page, "first.jpg").getByText("Encoding")).toBeVisible();
    await expect(frame(page, "second.jpg").getByText("Waiting")).toBeVisible();
    gate.release();
    await settled(page, 2);
  });
});
