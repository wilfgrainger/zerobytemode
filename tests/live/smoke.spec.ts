/**
 * The deployed site, read only. It needs no engine build: every input is a PNG made here.
 * The shared invariants apply (no console errors, nothing outside the origin), so injected
 * analytics or a third-party script at the edge would fail these.
 */
import JSZip from "jszip";
import {
  choose,
  compress,
  decode,
  downloadOf,
  expect,
  frame,
  notice,
  openApp,
  queue,
  save,
  setOptions,
  test,
  toolbar,
} from "../e2e/support/app";
import { magicType, photo, png, text } from "../e2e/support/images";

test.beforeEach(async ({ context }) => {
  context.on("request", (request) => {
    expect(request.method(), request.url()).toBe("GET");
  });
});

test("the live site loads as the local-only edition", async ({ page, request }) => {
  await openApp(page);
  await expect(page).toHaveTitle(/Open-source local image compressor/);
  await expect(page.getByRole("button", { name: "Choose images" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Private by design" })).toBeVisible();
  const policy = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content");
  expect(policy).toContain("connect-src 'self';");
  const manifest = await (await request.get("/release.json")).json();
  expect(manifest.privacy).toMatchObject({ processing: "local-only", imageUploads: false, analytics: false });
});

test("the live site compresses a PNG to each format and saves it", async ({ page }) => {
  await openApp(page);
  for (const format of ["image/jpeg", "image/png", "image/webp", "image/avif"] as const) {
    await setOptions(page, { format });
    const source = png(`${format.slice(6)}-source.png`, photo(240, 180, 91));
    await choose(page, [source]);
    await compress(page);
    const item = frame(page, source.name);
    await expect(item).toHaveAttribute("data-status", "done");
    const saved = await downloadOf(page, item);
    expect(magicType(saved.bytes)).toBe(format);
    expect(await decode(page, saved.bytes, format)).toEqual({ width: 240, height: 180 });
    await toolbar(page).getByRole("button", { name: "Clear" }).click();
  }
});

test("the live site zips a batch and refuses a text file by name", async ({ page }) => {
  await openApp(page);
  await choose(page, [text("notes.txt")]);
  await expect(notice(page)).toContainText("notes.txt");
  await expect(queue(page)).toHaveCount(0);

  await choose(page, [png("one.png", photo(160, 120, 92)), png("two.png", photo(160, 120, 93))]);
  await compress(page);
  const zip = await save(page, toolbar(page).getByRole("button", { name: "Download ZIP" }));
  expect(Object.keys((await JSZip.loadAsync(zip.bytes)).files)).toEqual(["one.png", "two.png"]);
});
