import { expect, type Locator, type Page } from "@playwright/test";

// Keep ongoing career markers stable across captures without pausing browser timers.
export async function fixVisualDate(page: Page) {
  await page.clock.setFixedTime(new Date("2026-10-10T12:00:00Z"));
}

export async function expectDrawnIcons(icons: Locator) {
  await expect.poll(() => icons.count()).toBeGreaterThan(0);
  for (const icon of await icons.all()) {
    await expect(icon).toBeVisible();
    await expect.poll(() => icon.evaluate(node => {
      const box = (node as SVGGraphicsElement).getBBox();
      return box.width > 0 && box.height > 0 && node.querySelectorAll("path, circle, rect, polygon, polyline, line, ellipse, use").length > 0;
    })).toBe(true);
  }
}

export async function stablePage(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(Array.from(document.images, image => {
      if (image.loading === "lazy" && !image.complete) image.loading = "eager";
      return image.decode().catch(() => {});
    }));
  });
  await expect(page.locator("footer a svg")).toHaveCount(5);
  await expectDrawnIcons(page.locator("footer a svg"));
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
}

export async function expectMediaLayout(media: Locator, selector?: "desktop" | "mobile") {
  await expect.poll(() => media.evaluate((dialog, size) => {
    const stage = dialog.querySelector("[data-preview-stage]")?.getBoundingClientRect();
    const types = dialog.querySelector("[data-media-controls]")?.getBoundingClientRect();
    if (!stage || !stage.width || !stage.height) return false;
    if (size === "desktop" && (!types || types.left < stage.right || Math.abs(types.top + types.height / 2 - stage.top - stage.height / 2) > 2)) return false;
    if (size === "mobile" && (!types || types.bottom > stage.top || Math.abs(types.left + types.width / 2 - stage.left - stage.width / 2) > 2)) return false;
    if (!size && types) return false;
    const controls = Array.from(dialog.querySelectorAll("[data-preview-arrow], [data-media-download], [data-media-zoom], [data-media-size], [data-media-enlarge]:not([hidden])"));
    return controls.every(control => {
      const bounds = control.getBoundingClientRect();
      return bounds.width > 0 && bounds.height > 0 && bounds.top >= stage.bottom && bounds.left >= stage.left - 1 && bounds.right <= stage.right + 1;
    });
  }, selector)).toBe(true);
}
