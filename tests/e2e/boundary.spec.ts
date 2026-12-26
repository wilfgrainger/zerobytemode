/** Journeys 11, 17 and 18: working without a network, asking nothing of anyone else, and the static page. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { choose, clear, compress, decode, downloadOf, expect, frame, openApp, save, setOptions, test, toolbar } from "./support/app";
import { avif, jpeg, magicType, photo, png, webp } from "./support/images";

async function batch(tag: string, seed: number) {
  return [
    await jpeg(`${tag}.jpg`, photo(200, 150, seed)),
    png(`${tag}.png`, photo(200, 150, seed + 1)),
    await webp(`${tag}.webp`, photo(200, 150, seed + 2), 100),
    await avif(`${tag}.avif`, photo(120, 90, seed + 3)),
  ];
}

test.describe("J11 offline after load", () => {
  test("J11: once a batch has run, another needs no network, and the page claims nothing about it", async ({ page, context }) => {
    await openApp(page);
    const first = await batch("first", 61);
    await choose(page, first);
    await compress(page);
    await clear(page);

    await context.setOffline(true);
    expect(await page.evaluate(() => navigator.onLine)).toBe(false);
    const second = await batch("second", 71);
    await choose(page, second);
    await compress(page);
    for (const file of second) {
      const item = frame(page, file.name);
      await expect(item).toHaveAttribute("data-status", "done");
      const saved = await downloadOf(page, item);
      expect(magicType(saved.bytes)).toBe(file.mimeType);
      expect(await decode(page, saved.bytes, file.mimeType)).not.toBeNull();
    }
    await page.locator("summary").click();
    await expect(page.locator("body")).not.toContainText(/offline/i);
  });
});

const POLICY: Record<string, string> = {
  "default-src": "'self'",
  "base-uri": "'self'",
  "object-src": "'none'",
  "form-action": "'none'",
  "script-src": "'self' 'unsafe-inline' 'wasm-unsafe-eval'",
  "style-src": "'self' 'unsafe-inline'",
  "img-src": "'self' data: blob:",
  "connect-src": "'self'",
  "font-src": "'self' data:",
  "worker-src": "'self'",
  "manifest-src": "'self'",
};

test.describe("J17 network boundary", () => {
  test("J17: a whole session talks to this origin only, stores nothing, under an unchanged policy", async ({ page, context }) => {
    await page.addInitScript(() => {
      const violations: string[] = [];
      Object.defineProperty(window, "__violations", { value: violations });
      document.addEventListener("securitypolicyviolation", (event) => violations.push(`${event.violatedDirective} ${event.blockedURI}`));
    });
    const paths: string[] = [];
    context.on("request", (request) => paths.push(new URL(request.url()).pathname));

    await openApp(page);
    await choose(page, await batch("session", 81));
    await compress(page);
    await save(page, toolbar(page).getByRole("button", { name: "Download ZIP" }));
    await page.getByRole("button", { name: "Preview session.jpg" }).click();
    await page.keyboard.press("Escape");
    await clear(page);
    await setOptions(page, { engine: "browser", format: "image/webp" });
    await choose(page, [png("native.png")]);
    await compress(page);
    await page.locator("summary").click();
    await page.waitForLoadState("networkidle");

    // The listener behind the origin check also sees what the worker fetches.
    for (const codec of ["jpeg", "png", "webp", "avif"]) {
      expect(paths.some((path) => path.includes(`zbm_${codec}_bg`)), `${codec} module request`).toBe(true);
    }

    const policy = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content");
    expect(
      Object.fromEntries(policy!.split(";").map((directive) => {
        const [name, ...sources] = directive.trim().split(/\s+/);
        return [name, sources.join(" ")];
      })),
    ).toEqual(POLICY);
    expect(await page.evaluate(() => (window as unknown as { __violations: string[] }).__violations)).toEqual([]);

    expect(await context.cookies()).toEqual([]);
    expect(
      await page.evaluate(async () => ({
        local: Object.keys(localStorage),
        session: Object.keys(sessionStorage),
        databases: indexedDB.databases ? (await indexedDB.databases()).map((db) => db.name) : [],
        caches: "caches" in window ? await caches.keys() : [],
        workers: "serviceWorker" in navigator ? (await navigator.serviceWorker.getRegistrations()).length : 0,
      })),
    ).toEqual({ local: [], session: [], databases: [], caches: [], workers: 0 });

    // No way to submit anything, and nothing to sign up or pay for.
    await expect(page.locator("form, iframe")).toHaveCount(0);
    await expect(page.locator('script[src^="http"], script[src^="//"]')).toHaveCount(0);
    await expect(page.locator('input[type="email"], input[type="password"]')).toHaveCount(0);
    await expect(page.getByText(/checkout|subscription|billing|magic link|Go Pro|Upgrade|Sign in/i)).toHaveCount(0);
  });
});

test.describe("J18 built page", () => {
  test("J18: the static HTML states the product and offers nothing to buy", async () => {
    test.info().annotations.push({ type: "no-page" });
    const html = await readFile(join(__dirname, "../../out/index.html"), "utf8");
    for (const marker of [
      "No account",
      "No paywall",
      "All unlocked",
      "Release provenance",
      "Private by design",
      "Local session",
      "Compress images",
    ]) {
      expect(html, marker).toContain(marker);
    }
    expect(html).not.toMatch(/checkout|billing|magic link|stripe/i);
  });
});
