import { choose, compressButton, expect, queue, settled, toolbar } from "./app";
import { corruptPng, jpeg, photo, png, text, webp } from "./images";
import type { Page } from "@playwright/test";

/** Six results, one failure and a rejection notice: the fullest the page gets. */
export async function fill(page: Page) {
  await choose(page, [
    await jpeg("morning-light-over-the-harbour-wall.jpg", photo(240, 180, 51), 100),
    png("interface.png", photo(240, 180, 52)),
    await webp("poster.webp", photo(240, 180, 53), 100),
    await jpeg("kitchen.jpg", photo(240, 180, 54), 20),
    png("chart.png", photo(240, 180, 55)),
    png("map.png", photo(240, 180, 56)),
    corruptPng("damaged.png"),
    text("notes.txt"),
  ]);
  await compressButton(page).click();
  await settled(page, 7);
  await expect(queue(page).locator("[data-developed]")).toHaveCount(6);
  await expect(toolbar(page).getByRole("button", { name: "Download ZIP" })).toBeEnabled();
  // The action button reports the batch, then offers the failed file again.
  await expect(compressButton(page)).toHaveAccessibleName("Compress 1", { timeout: 10_000 });
}
