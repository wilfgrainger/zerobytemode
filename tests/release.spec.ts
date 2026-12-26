import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

test.describe("release provenance", () => {
  test("shows the deployed version, commit and workflow", async ({ page }) => {
    await page.goto("/");

    const release = page.getByRole("region", { name: /deployed release/i });
    await expect(release).toBeVisible();
    await expect(release).toContainText("Release provenance");
    await expect(release).toContainText("v2.0.0");
    await expect(release.getByRole("link", { name: /run #/i })).toHaveAttribute(
      "href",
      /github\.com\/wilfgrainger\/zerobytemode\/actions/,
    );
    await expect(release.getByRole("link", { name: "Release manifest" })).toHaveAttribute(
      "href",
      "/release.json",
    );
  });

  test("publishes a machine-readable local-only release manifest", async ({ request }) => {
    const response = await request.get("/release.json");
    expect(response.ok()).toBeTruthy();

    const release = await response.json();
    expect(release).toMatchObject({
      schemaVersion: 1,
      product: "ZeroByteMode",
      version: "2.0.0",
      privacy: {
        processing: "local-only",
        imageUploads: false,
        analytics: false,
        accounts: false,
      },
    });
    expect(release.commit).toBeTruthy();
    expect(release.workflowUrl).toContain(
      "github.com/wilfgrainger/zerobytemode/actions",
    );
  });
});

test("the published notices carry the licence of everything the site ships", async ({ request }) => {
  const root = join(__dirname, "..");
  const read = (path: string) => readFileSync(join(root, path), "utf8");
  const words = (text: string) => text.replace(/\s+/g, " ").trim();
  const response = await request.get("/licenses.txt");
  expect(response.ok()).toBeTruthy();
  const notices = words(await response.text());

  // Fonts and vendored components: each licence file, whole.
  const fonts = readdirSync(join(root, "src/app/fonts")).filter((name) => name.endsWith("-LICENSE.txt"));
  expect(fonts).toHaveLength(2);
  for (const path of [...fonts.map((name) => `src/app/fonts/${name}`), "src/components/liquid-glass/LICENSE"]) {
    expect(notices, path).toContain(words(read(path)));
  }

  // npm: every production dependency at its installed version, and what those bring into the bundle.
  const { dependencies } = JSON.parse(read("package.json"));
  const bundled = ["scheduler", "pako", "lie", "immediate", "setimmediate", "@swc/helpers", "tailwindcss"];
  for (const name of [...Object.keys(dependencies), ...bundled]) {
    const { version } = JSON.parse(read(`node_modules/${name}/package.json`));
    expect(notices, name).toContain(`${name} ${version} [`);
  }
  expect(notices).toContain("Copyright (c) Meta Platforms, Inc. and affiliates.");
  expect(notices).toContain("Vercel, Inc.");
  expect(notices).toContain("Jean-loup Gailly and Mark Adler");
  // Next.js copies these polyfills into the site without installing them as packages.
  expect(notices).toContain("Denis Pushkarev");
  expect(notices).toContain("GitHub, Inc.");
});
