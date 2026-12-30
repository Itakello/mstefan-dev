import { expect, test } from "@playwright/test";
import { checkThemeReload } from "./visual-ready";

for (const theme of ["light", "dark"] as const) {
  test(`reload keeps the ${theme} theme icon before and after hydration`, async ({ page }) => {
    await checkThemeReload(page, theme);
  });
}

for (const pathname of ["/en/icon-check", "/fr/old-page"]) {
  test(`${pathname} initializes the saved favicon without hydration`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.addInitScript(() => localStorage.setItem("theme", "dark"));
    await page.route("**/_next/static/**", route => route.request().resourceType() === "script" ? route.abort() : route.continue());
    await page.goto(pathname);
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    await expect(page.locator('link[rel="icon"]')).toHaveCount(1);
    await expect(page.locator('link[rel="icon"]')).toHaveAttribute("href", "/icon.png");
  });
}

for (const systemTheme of ["light", "dark"] as const) {
  test(`forced ${systemTheme} colors keep the mark visible with the opposite saved theme`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.emulateMedia({ colorScheme: systemTheme, forcedColors: "active" });
    await page.addInitScript(theme => localStorage.setItem("theme", theme), systemTheme === "dark" ? "light" : "dark");
    await page.goto("/en/icon-check");
    await expect(page.locator("header img:visible")).toHaveCount(0);
    const mark = page.locator(".header-mark-forced");
    await expect(mark).toBeVisible();
    await expect.poll(() => mark.evaluate(element => {
      const style = getComputedStyle(element);
      return style.backgroundColor === getComputedStyle(document.body).color && style.maskImage.includes("/icon.png");
    })).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`logo-forced-${systemTheme}.png`) });
  });
}

for (const locale of ["en", "it"]) {
  for (const width of [1280, 768, 640, 390]) {
    test(`${locale} ${width}px menu, header and favicon follow the selected theme`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.setExtraHTTPHeaders({ "x-real-ip": "127.0.0.1" });
      await page.emulateMedia({ colorScheme: "dark" });
      await page.addInitScript(() => {
        if (!localStorage.getItem("theme")) localStorage.setItem("theme", "light");
      });
      await page.goto(`/${locale}/icon-check`);
      const icon = page.locator("header img:visible");
      const favicon = page.locator('link[rel="icon"]');
      const open = page.getByRole("button", { name: locale === "it" ? "Apri navigazione" : "Open navigation", exact: true });
      const close = page.getByRole("button", { name: locale === "it" ? "Chiudi navigazione" : "Close navigation", exact: true });
      const toggle = page.getByRole("button", { name: locale === "it" ? "Cambia tema" : "Toggle theme", exact: true });
      const switchLanguage = page.getByRole("button", { name: locale === "it" ? "English" : "Italiano", exact: true });
      const currentLanguage = page.getByRole("button", { name: locale === "it" ? "Italiano" : "English", exact: true });
      await expect(icon).toHaveAttribute("src", "/icon-light.png");
      await expect.poll(() => icon.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
      await expect(favicon).toHaveAttribute("href", "/icon-light.png");
      if (width < 768) await expect(toggle).toBeHidden();
      else {
        await expect(open).toHaveCount(0);
        await expect(page.getByRole("navigation", { name: locale === "it" ? "Navigazione principale" : "Main navigation", exact: true })).toBeVisible();
        await expect(page.getByRole("navigation", { name: locale === "it" ? "Navigazione e preferenze" : "Navigation and preferences", exact: true })).toHaveCount(0);
        await expect(toggle).toBeVisible();
        await expect(switchLanguage).toBeVisible();
      }
      const logo = page.getByRole("button", { name: locale === "it" ? "Fai girare il logo" : "Spin the logo" });
      await logo.click();
      await logo.press("Space");
      await expect(logo.locator("span").first()).toHaveAttribute("style", /rotate\(2turn\)/);
      await expect(page).toHaveURL(new RegExp(`/${locale}/icon-check$`));
      if (width < 768) await open.click();
      await expect(toggle).toHaveAttribute("aria-pressed", "false");
      await expect(switchLanguage).toBeVisible();
      await expect(currentLanguage).toHaveCount(0);
      await expect(page.getByRole("menuitemradio")).toHaveCount(0);
      if (width < 768) {
        await switchLanguage.press("Escape");
        await expect(open).toBeFocused();
        await expect(toggle).toBeHidden();
        await open.click();
        await page.locator("main").click({ position: { x: 5, y: 5 } });
        await expect(toggle).toBeHidden();
        await open.click();
      }
      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-pressed", "true");
      await expect(icon).toHaveAttribute("src", "/icon.png");
      await expect(favicon).toHaveAttribute("href", "/icon.png");
      if (width < 768) await close.click();
      await page.getByRole("link", { name: locale === "it" ? "Home di Massimo Stefan" : "Massimo Stefan home", exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}$`));
      await expect(favicon).toHaveAttribute("href", "/icon.png");
      if (width < 768) await open.click();
      await page.locator("header").getByRole("link", { name: locale === "it" ? "Percorso" : "Journey", exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/about$`));
      await expect(icon).toHaveAttribute("src", "/icon.png");
      await expect(favicon).toHaveAttribute("href", "/icon.png");
      await page.reload();
      await expect(icon).toHaveAttribute("src", "/icon.png");
      await expect(favicon).toHaveAttribute("href", "/icon.png");
      if (width < 768) await open.click();
      await toggle.click();
      await expect(icon).toHaveAttribute("src", "/icon-light.png");
      await expect(favicon).toHaveAttribute("href", "/icon-light.png");
      await switchLanguage.press("Enter");
      const nextLocale = locale === "it" ? "en" : "it";
      await expect(page).toHaveURL(new RegExp(`/${nextLocale}/about$`));
      await expect(favicon).toHaveAttribute("href", "/icon-light.png");
      await expect(switchLanguage).toBeHidden();
      if (width < 768) await page.getByRole("button", { name: nextLocale === "it" ? "Apri navigazione" : "Open navigation", exact: true }).click();
      await expect(currentLanguage).toBeVisible();
      await expect(switchLanguage).toHaveCount(0);
    });
  }
}

for (const width of [640, 390]) {
  test(`${width}px menu closes when keyboard focus leaves`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/en/icon-check");
    await page.getByRole("button", { name: "Open navigation", exact: true }).click();
    const theme = page.getByRole("button", { name: "Toggle theme", exact: true });
    await theme.press("Tab");
    await expect(theme).toBeHidden();
    await expect(page.getByRole("button", { name: "Open navigation", exact: true })).toHaveAttribute("aria-expanded", "false");
  });

  test(`${width}px navigation landmarks have distinct names`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/en/icon-check");
    await page.getByRole("button", { name: "Open navigation", exact: true }).click();
    await expect(page.getByRole("navigation", { name: "Main navigation", exact: true })).toBeHidden();
    await expect(page.getByRole("navigation", { name: "Navigation and preferences", exact: true })).toBeVisible();
  });

  test(`${width}px menu closes after browser history navigation`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const response = await page.goto("/en/projects");
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("heading", { name: "Journey", exact: true })).toBeVisible();
    await page.getByRole("link", { name: "Massimo Stefan home", exact: true }).click();
    await expect(page).toHaveURL(/\/en$/);
    await page.getByRole("button", { name: "Open navigation", exact: true }).click();
    await page.goBack();
    await expect(page).toHaveURL(/\/en\/projects$/);
    await expect(page.getByRole("button", { name: "Open navigation", exact: true })).toHaveAttribute("aria-expanded", "false");
  });
}


test("system theme and manual toggle work when local storage is blocked", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get() { throw new DOMException("blocked", "SecurityError"); },
    });
  });
  await page.goto("/en");
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await page.getByRole("button", { name: "Toggle theme", exact: true }).click();
  await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
});

test("desktop header tracks Journey detail scrolling and resets on Home", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 640 });
  await page.goto("/it/about");
  const header = page.getByRole("banner");
  const logo = header.locator("img:visible");
  await expect(header.getByRole("button", { name: "Cambia tema" })).toBeEnabled();
  await page.locator("#journey-detail").evaluate(element => element.scrollTop = 100);
  await expect(logo).toHaveCSS("rotate", "55deg");
  const box = await logo.boundingBox();
  const bounds = await header.boundingBox();
  expect(box!.x + box!.width / 2).toBeCloseTo(bounds!.x + bounds!.width / 2);
  await header.getByRole("link", { name: "Home di Massimo Stefan" }).click();
  await expect(page).toHaveURL(/\/it\/?$/);
  await expect(logo).toHaveCSS("rotate", "0deg");
  await page.evaluate(() => window.scrollTo(0, 100));
  await expect(logo).toHaveCSS("rotate", "55deg");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(logo).toHaveCSS("rotate", "0deg");
});

test("mobile header follows scroll and respects reduced motion", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 640 });
  await page.goto("/it/about");
  await expect(page.locator("html")).toHaveCSS("overscroll-behavior-y", "none");
  const header = page.getByRole("banner");
  const logo = header.locator("img:visible");
  await expect(header.getByRole("button", { name: "Apri navigazione" })).toBeEnabled();
  await expect(header).toHaveCSS("height", "68px");
  await page.evaluate(() => window.scrollTo(0, 200));
  await expect(header).toHaveCSS("height", "56px");
  await expect(logo).toHaveCSS("rotate", "110deg");
  const box = await logo.boundingBox();
  expect(box!.x + box!.width / 2).toBeCloseTo(await header.evaluate(element => element.clientWidth / 2));
  await expect(header.getByText("Massimo Stefan")).toBeInViewport();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(logo).toHaveCSS("rotate", "0deg");
  await expect(header).toHaveCSS("height", "68px");
});

test("mobile Journey heading turns the chevron and restores focus when closed", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto("/it/about");
  const toggle = page.locator("h1 button");
  const arrow = toggle.locator("svg");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await arrow.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(arrow).toHaveCSS("transform", "matrix(-1, 0, 0, -1, 0, 0)");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(arrow).toHaveCSS("transform", "none");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByRole("button", { name: "Apri timeline" }).press("Enter");
  await expect(toggle).toBeFocused();
  await expect(arrow).toHaveCSS("transition-duration", "0s");
  await toggle.press("Escape");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(toggle).toBeFocused();
});

test("only manual theme changes with motion enabled fade the page", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => {
    document.addEventListener("animationstart", event => {
      if (event.pseudoElement === "::view-transition-new(root)") {
        document.documentElement.dataset.themeFade = "started";
      }
    });
  });
  await page.goto("/en/icon-check");
  const root = page.locator("html");
  await expect(page.locator("button[aria-controls=site-navigation]")).toBeEnabled();
  const toggle = page.getByRole("button", { name: "Toggle theme" });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(root).not.toHaveAttribute("data-theme-fade");
  await toggle.click();
  await expect(root).toHaveAttribute("data-theme-fade", "started");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await toggle.press("Enter");
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(root).not.toHaveAttribute("data-theme-fade");
});
