import { seedPortfolio } from "./portfolio-fixture";
// spec: specs/mstefan-site-review.md
// seed: e2e/seed.ts

import type { Page } from "@playwright/test";

import { readFile } from "node:fs/promises";
import { installOfflineReview } from "./offline-review";
import { fixVisualDate } from "./visual-ready";

import { websiteScreenshotPaths } from "../lib/websiteScreenshots";

import { expect, showReviewStep, test } from "./seed";

async function toggleTheme(page: Page) {
  const mobile = (page.viewportSize()?.width ?? 1280) < 768;
  if (mobile) await page.getByRole("button", { name: "Open navigation", exact: true }).click();
  await page.getByRole("button", { name: "Toggle theme", exact: true }).click();
  if (mobile) await page.getByRole("button", { name: "Close navigation", exact: true }).click();
}

test.describe("Public website review", () => {
  test.beforeEach(async ({ context, page }) => {
    await installOfflineReview(context);
    await fixVisualDate(page);
  });
  test("Footer opens the localized contact form and lists Instagram after X", async ({ page }) => {
    for (const locale of ["en", "it"]) {
      await page.goto(`/${locale}/about`);
      const footer = page.getByRole("contentinfo");
      await page.setViewportSize({ width: 640, height: 800 });
      expect(await footer.evaluate(node => node.scrollWidth - node.clientWidth)).toBe(0);
      await expect(footer.getByRole("link")).toHaveText(["Email", "GitHub", "LinkedIn", "X", "Instagram"]);
      await expect(footer.getByRole("link", { name: "Instagram" })).toHaveAttribute("href", "https://www.instagram.com/itakello/");
      const email = footer.getByRole("link", { name: "Email" });
      await email.click();
      await expect(page).toHaveURL(new RegExp(`/${locale}#home-contact$`));
      const field = page.locator('#home-contact input[name="email"]');
      await expect(field).toBeInViewport();
      const toggle = page.locator('[aria-controls="home-contact"]');
      await expect(toggle).toBeInViewport({ ratio: 1 });
      const contact = page.locator("#home-contact");
      await expect(contact).toHaveCSS("box-shadow", "none");
      const distanceFromTarget = () => contact.evaluate(node => {
        const headerInset = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop);
        const margin = parseFloat(getComputedStyle(node).scrollMarginTop);
        return Math.abs(node.getBoundingClientRect().top - headerInset - margin);
      });
      await expect.poll(distanceFromTarget).toBeLessThan(1);
      await email.click();
      await expect.poll(distanceFromTarget).toBeLessThan(1);
      await toggle.click();
      await expect(field).toBeHidden();
      await email.click();
      await expect(field).toBeInViewport();
    }
  });

  test("Review the primary bilingual visitor journey", async ({ page }, testInfo) => {
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    for (const locale of ["en", "it"] as const) {
      const it = locale === "it";
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto(`/${locale}`);
      await expect(page.locator("h1")).toHaveText(it
        ? "Raccontami il problema. Alla soluzione ci pensiamo insieme."
        : "Tell me about the problem. Let's figure out the solution together.");
      await expect(page.getByRole("heading", { name: it ? "Lavori selezionati" : "Selected work" })).toBeVisible();
      await page.getByRole("button", { name: it ? "Parliamone" : "Let's talk", exact: true }).click();
      await expect(page.getByLabel(it ? "La tua email" : "Your email")).toBeVisible();
      await page.getByRole("link", { name: it ? /Esplora il mio percorso/ : /Explore my journey/ }).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/about$`));
      await expect(page.locator("#career-story")).toBeVisible();
      const portrait = page.locator("#career-story figure img");
      await expect(portrait).toBeVisible();
      await expect.poll(() => portrait.evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
      const portraitAlt = (await portrait.getAttribute("alt"))!;
      const filterToggle = page.getByRole("button", { name: it ? /^Filtra percorso/ : /^Filter journey/ });
      const filterPanel = page.getByRole("group", { name: it ? "Filtra percorso" : "Filter journey", includeHidden: true });
      const filters = filterPanel.locator("button[data-filter-group]");
      const chooseFilter = async (index: number) => {
        await filterToggle.click();
        await filters.nth(0).click();
        if (index !== 0) await filters.nth(index).click();
        await expect(filterPanel).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(filterPanel).toBeHidden();
        await expect(filterToggle).toBeFocused();
      };
      await expect(filterToggle).toHaveAttribute("aria-expanded", "false");
      await expect(filterPanel).toBeHidden();
      await expect(filters).toHaveCount(3);
      await expect(filters.nth(0)).toHaveAttribute("aria-pressed", "true");
      await expect(filters.nth(1)).toHaveAttribute("aria-pressed", "false");
      await expect(filters.nth(2)).toHaveAttribute("aria-pressed", "false");
      const websites = filterPanel.getByRole("button", { name: it ? "Progetti · Sito web" : "Projects · Website", exact: true });
      await filterToggle.click();
      await expect(websites).toBeVisible();
      await expect(filterPanel.getByRole("button", { name: it ? "Progetti · Formazione" : "Projects · Education", exact: true })).toHaveCount(0);
      await page.keyboard.press("Escape");
      const rail = page.getByRole("navigation", { name: it ? "Esperienze e progetti" : "Experience and projects", exact: true });
      await rail.locator("li[data-entry] button").filter({ hasText: "Amazon" }).click();
      await expect(page.locator("#career-story h2")).toHaveText("Software Development Engineer I");
      await expect(page.locator("#career-story .work-category")).toHaveText(it ? "Lavoro" : "Work");
      await expect(page.locator('#career-story .work-category svg[aria-hidden="true"]')).toBeVisible();
      await expect(rail.locator(".work-category")).toHaveCount(0);
      await expect(page.locator("#career-story").getByRole("img", {name: portraitAlt, exact: true})).toHaveCount(0);
      await expect(page.locator("#career-story")).toContainText(it ? "Date non indicate" : "Dates not provided");
      const experienceUrl = page.url();
      await chooseFilter(2);
      await expect(filterToggle).toHaveAccessibleName(it ? "Filtra percorso · Progetti" : "Filter journey · Projects");
      await expect(filters.nth(0)).toHaveAttribute("aria-pressed", "false");
      await expect(filters.nth(1)).toHaveAttribute("aria-pressed", "false");
      await expect(filters.nth(2)).toHaveAttribute("aria-pressed", "true");
      await expect(rail.locator("li[data-entry] button").filter({ hasText: "Amazon" })).toHaveCount(0);
      const project = rail.locator("li[data-entry] button").filter({ hasText: "mstefan.dev" });
      await project.click();
      await expect(page.locator("#selected-work-title")).toHaveText("mstefan.dev");
      await expect(page.getByRole("link", { name: it ? "Visita il sito" : "Visit website", exact: true })).toHaveAttribute("href", `https://www.mstefan.dev/${locale}`);
      await filterToggle.click();
      await filters.nth(0).click();
      await websites.click();
      await expect(filterPanel).toBeVisible();
      await expect(websites).toHaveAttribute("aria-pressed", "true");
      await expect(filters.nth(2)).toHaveAttribute("aria-pressed", "mixed");
      const research = filterPanel.getByRole("button", { name: it ? "Progetti · Ricerca" : "Projects · Research", exact: true });
      await research.click();
      await expect(filters.nth(2)).toHaveAttribute("aria-pressed", "true");
      await expect(websites).toHaveAttribute("aria-pressed", "true");
      await expect(research).toHaveAttribute("aria-pressed", "true");
      await expect(rail.locator("li[data-entry] button", { hasText: "LLM Interaction Simulator" })).toHaveCount(1);
      await research.click();
      await expect(filters.nth(2)).toHaveAttribute("aria-pressed", "mixed");
      await page.keyboard.press("Escape");
      expect(new URL(page.url()).searchParams.get("type")).toBe("website");
      await expect(rail.locator("li[data-entry] button", { hasText: "LLM Interaction Simulator" })).toHaveCount(0);
      await project.click();
      expect(new URL(page.url()).searchParams.get("type")).toBe("website");
      await chooseFilter(1);
      expect(new URL(page.url()).searchParams.get("type")).toBeNull();
      await expect(filterToggle).toHaveAccessibleName(it ? "Filtra percorso · Esperienze" : "Filter journey · Experience");
      await expect(filters.nth(0)).toHaveAttribute("aria-pressed", "false");
      await expect(filters.nth(1)).toHaveAttribute("aria-pressed", "true");
      await expect(filters.nth(2)).toHaveAttribute("aria-pressed", "false");
      await expect(page.locator("#selected-work-title")).toHaveText("mstefan.dev");
      await chooseFilter(0);
      await expect(filters.nth(0)).toHaveAttribute("aria-pressed", "true");
      await expect(filters.nth(1)).toHaveAttribute("aria-pressed", "false");
      await expect(filters.nth(2)).toHaveAttribute("aria-pressed", "false");
      await page.goBack();
      await expect(filterToggle).toHaveAccessibleName(it ? "Filtra percorso · Esperienze" : "Filter journey · Experience");
      await page.goForward();
      await expect(filterToggle).toHaveAccessibleName(it ? "Filtra percorso" : "Filter journey");
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 844 });
        const expand = page.getByRole("button", { name: it ? "Espandi percorso" : "Expand journey", exact: true });
        if (await expand.isVisible()) await expand.click();
        await expect(page.getByRole("button", { name: it ? "Chiudi percorso" : "Close journey", exact: true })).toBeVisible();
        await rail.locator("li[data-entry] button").filter({ hasText: "mstefan.dev" }).click();
        await expect(page.locator("#selected-work-title")).toHaveText("mstefan.dev");
        await expect(expand).toBeVisible();
        await expand.click();
        await page.getByRole("button", { name: it ? "Chiudi percorso" : "Close journey", exact: true }).press("Escape");
        await expect(expand).toBeFocused();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await page.screenshot({ path: `.artifacts/playwright/journey-${locale}-${width}.png`, fullPage: true });
      }
      await page.goto(experienceUrl);
      await expect(page.locator("#career-story h2")).toHaveText("Software Development Engineer I");
      await expect(page.locator("#career-story .work-category")).toHaveText(it ? "Lavoro" : "Work");
      await expect(page.locator('#career-story .work-category svg[aria-hidden="true"]')).toBeVisible();
      await expect(rail.locator(".work-category")).toHaveCount(0);
      await page.goto(`/${locale}/projects?project=mstefan-dev`);
      await expect(page).toHaveURL(new RegExp(`/${locale}/about\\?project=mstefan-dev$`));
      await expect(page.locator("#selected-work-title")).toHaveText("mstefan.dev");
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/en");
    await toggleTheme(page);
    await expect(page.locator("html")).toHaveClass(/dark/);
    await page.goto("/en/about?project=mstefan-dev");
    const italian = page.getByRole("button", { name: "Italiano", exact: true });
    await expect(italian).toBeVisible();
    await expect(page.getByRole("button", { name: "English", exact: true })).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath("language-switch-en-desktop-dark.png") });
    await italian.hover();
    await expect(italian).toHaveCSS("background-color", "rgba(255, 255, 255, 0.1)");
    await page.screenshot({ path: testInfo.outputPath("language-switch-en-desktop-dark-hover.png") });
    await page.mouse.move(0, 0);
    await page.getByRole("link", { name: "Activity", exact: true }).press("Tab");
    await expect(italian).toBeFocused();
    await expect(italian).toHaveCSS("box-shadow", /rgb\(/);
    await page.screenshot({ path: testInfo.outputPath("language-switch-en-desktop-dark-focus.png") });
    await italian.click();
    await expect(page).toHaveURL(/\/it\/about\?project=mstefan-dev$/);
    await expect(page.locator("html")).toHaveClass(/dark/);
    await expect(page.locator("#selected-work-title")).toHaveText("mstefan.dev");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Apri navigazione", exact: true }).click();
    const english = page.getByRole("button", { name: "English", exact: true });
    await expect(english).toBeVisible();
    await expect(italian).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath("language-switch-it-mobile-dark.png") });
    await english.click();
    await expect(page).toHaveURL(/\/en\/about\?project=mstefan-dev$/);
    await expect(page.locator("#selected-work-title")).toHaveText("mstefan.dev");
    await page.setViewportSize({ width: 1280, height: 900 });
    await toggleTheme(page);
    await expect(page.locator("html")).not.toHaveClass(/dark/);
    await italian.hover();
    await expect(italian).toHaveCSS("background-color", "rgba(0, 0, 0, 0.05)");
    await page.screenshot({ path: testInfo.outputPath("language-switch-en-desktop-light-hover.png") });
    await page.mouse.move(0, 0);
    await page.getByRole("link", { name: "Activity", exact: true }).press("Tab");
    await expect(italian).toBeFocused();
    await expect(italian).toHaveCSS("box-shadow", /rgb\(/);
    await page.screenshot({ path: testInfo.outputPath("language-switch-en-desktop-light-focus.png") });
    await page.emulateMedia({ forcedColors: "active" });
    await expect(italian).toBeFocused();
    await expect(italian).toHaveCSS("outline-style", "solid");
    await expect(italian).toHaveCSS("outline-width", "2px");
    await page.screenshot({ path: testInfo.outputPath("language-switch-en-desktop-forced-colors-focus.png") });
    expect(errors).toEqual([]);
  });

  test("Preview arrows, mobile swipe, size changes, and localized labels", async ({ page, context }) => {
    await seedPortfolio("pages");
    await page.route("**/website-previews/**", async route => {
      const mobile = route.request().url().includes("-mobile.png");
      const paths = websiteScreenshotPaths("https://www.mstefan.dev", "en");
      await route.fulfill({ body: await readFile(`public${paths[mobile ? "mobile" : "desktop"]}`), contentType: "image/png" });
    });
    await page.goto("/en/about?project=mstefan-dev");
    await page.goto("/en/about?project=mstefan-dev");
    const controls = page.getByRole("group", { name: "Preview page", exact: true });
    const next = page.getByRole("button", { name: "Next preview", exact: true });
    const previous = page.getByRole("button", { name: "Previous preview", exact: true });
    const image = page.getByRole("img", { name: "Desktop: Screenshot of mstefan.dev", exact: true });
    await expect(controls).toContainText("Homepage · 1 / 3");
    await expect(page.getByRole("combobox", { name: "Preview page", exact: true })).toHaveCount(0);
    await page.screenshot({ path: ".artifacts/playwright/work-preview-arrows-desktop.png", fullPage: true });
    await toggleTheme(page);
    await expect(page.locator('footer [data-brand-icon="github"]')).toHaveCSS("color", "rgba(255, 255, 255, 0.65)");
    await page.screenshot({ path: ".artifacts/playwright/work-preview-arrows-desktop-dark.png", fullPage: true });
    await toggleTheme(page);
    await next.focus();
    await next.press("Enter");
    await expect(next).toBeFocused();
    await expect(controls).toContainText("Experience · 2 / 3");
    await expect(image).toHaveAttribute("src", websiteScreenshotPaths("https://www.mstefan.dev/en/about", "en").desktop);
    await page.getByRole("group", { name: "Preview size" }).getByRole("button", { name: "Mobile", exact: true }).click();
    const mobileImage = page.getByRole("img", { name: "Mobile: Screenshot of mstefan.dev", exact: true });
    await expect(mobileImage).toHaveAttribute("src", websiteScreenshotPaths("https://www.mstefan.dev/en/about", "en").mobile);
    await next.click();
    await expect(controls).toContainText("Work · 3 / 3");
    await expect(mobileImage).toHaveAttribute("src", websiteScreenshotPaths("https://www.mstefan.dev/en/projects", "en").mobile);
    await next.click();
    await expect(controls).toContainText("Homepage · 1 / 3");
    await previous.click();
    await expect(controls).toContainText("Work · 3 / 3");
    await page.goto("/en/about?project=the-karakal-times");
    await expect(controls).toHaveCount(0);
    await page.goto("/en/about?project=mstefan-dev");
    await expect(controls).toContainText("Homepage · 1 / 3");
    await page.getByRole("group", { name: "Preview size" }).getByRole("button", { name: "Mobile", exact: true }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    const preview = page.locator("[data-work-preview]");
    await preview.scrollIntoViewIfNeeded();
    await page.screenshot({ path: ".artifacts/playwright/work-preview-arrows-mobile.png", fullPage: true });
    await toggleTheme(page);
    await expect(page.locator('footer [data-brand-icon="github"]')).toHaveCSS("color", "rgba(255, 255, 255, 0.65)");
    await page.screenshot({ path: ".artifacts/playwright/work-preview-arrows-mobile-dark.png", fullPage: true });
    await toggleTheme(page);
    await preview.scrollIntoViewIfNeeded();
    const box = (await preview.boundingBox())!;
    const cdp = await context.newCDPSession(page);
    const swipe = async (dx: number, dy: number) => {
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      for (let i = 1; i <= 4; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + dx * i / 4, y: y + dy * i / 4 }] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    };
    await swipe(-90, 0);
    await expect(controls).toContainText("Experience · 2 / 3");
    await expect(mobileImage).toHaveAttribute("src", websiteScreenshotPaths("https://www.mstefan.dev/en/about", "en").mobile);
    await swipe(90, 0);
    await expect(controls).toContainText("Homepage · 1 / 3");
    const scrollBefore = await page.evaluate(() => window.scrollY);
    await swipe(0, -90);
    await expect(controls).toContainText("Homepage · 1 / 3");
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(scrollBefore);
    await expect(preview).toHaveCSS("touch-action", "pan-y pinch-zoom");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await next.click();
    await expect(mobileImage).toHaveAttribute("src", websiteScreenshotPaths("https://www.mstefan.dev/en/about", "en").mobile);
    await expect(preview.locator("div").first()).toHaveCSS("transform", "none");
    await page.setViewportSize({ width: 320, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.goto("/it/about?project=mstefan-dev");
    await page.goto("/it/about?project=mstefan-dev");
    const category = page.locator('section[aria-labelledby="selected-work-title"] .work-category');
    await expect(category).toHaveText("Sito web");
    await expect(category.locator('svg[aria-hidden="true"]')).toBeVisible();
    await expect(page.getByRole("group", { name: "Pagina anteprima", exact: true })).toContainText("Pagina iniziale · 1 / 3");
    await page.getByRole("button", { name: "Anteprima successiva", exact: true }).click();
    await expect(page.getByRole("group", { name: "Pagina anteprima", exact: true })).toContainText("Esperienza · 2 / 3");
  });

  test("Missing screenshots retain the external visit link and recover on switching", async ({ page }) => {
    await page.route("**/website-previews/**/en-desktop.png", route => route.fulfill({ status: 404, body: "" }));
    await page.goto("/en/websites");
    await expect(page).toHaveURL(/\/en\/about(?:\?.*)?$/);
    await page.goto("/en/about?project=mstefan-dev");
    await expect(page.getByRole("status")).toHaveText("Screenshot unavailable. You can still visit the website.");
    await expect(page.locator("iframe")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Visit website", exact: true })).toHaveAttribute("href", "https://www.mstefan.dev/en");
    await page.getByRole("group", { name: "Preview size" }).getByRole("button", { name: "Mobile", exact: true }).click();
    const image = page.getByRole("img", { name: "Mobile: Screenshot of mstefan.dev", exact: true });
    await expect.poll(() => image.evaluate(node => (node as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    await expect(page.getByRole("status")).toHaveCount(0);
  });

  test("Screenshot failures before hydration show the unavailable message", async ({ page }) => {
    await seedPortfolio("one");
    const scripts: import("@playwright/test").Route[] = [];
    const deferScript = (route: import("@playwright/test").Route) => { scripts.push(route); };
    await page.route("**/*.js", deferScript);
    await page.route("**/website-previews/**", route => route.fulfill({ status: 404, body: "" }));
    await page.goto("/en/about?project=mstefan-dev", { waitUntil: "commit" });
    const image = page.getByRole("img", { name: "Desktop: Screenshot of mstefan.dev", exact: true });
    await expect.poll(() => image.evaluate(node => {
      const image = node as HTMLImageElement;
      return image.complete && image.naturalWidth === 0;
    })).toBe(true);
    await page.unroute("**/*.js", deferScript);
    await Promise.all(scripts.map(route => route.continue()));
    await expect(page.getByRole("status")).toHaveText("Screenshot unavailable. You can still visit the website.");
    await expect(page.getByRole("link", { name: "Visit website", exact: true })).toBeVisible();
  });

  test("Gallery handles one, empty, and unavailable publication states", async ({ page }) => {
    const state = process.env.VISUAL_PAYLOAD_FIXTURE_STATE;
    if (!state) throw new Error("Missing publication fixture state");
    await seedPortfolio("one");
    await page.goto("/it/about?project=mstefan-dev");
    await expect(page.locator("#selected-work-title")).toHaveText("mstefan.dev");
    const stack = page.getByRole("complementary", { name: "Tecnologie di mstefan.dev raggruppate per categoria" });
    for (const width of [900, 640, 576, 360]) {
      await page.setViewportSize({ width, height: 800 });
      const details = await page.locator("#selected-work-title").boundingBox();
      const panel = await stack.boundingBox();
      await expect(stack.locator("[data-work-stack]")).toHaveCSS("overflow", "visible");
      const section = await page.locator("[data-work-content]").evaluate(node => { const box = node.getBoundingClientRect(), style = getComputedStyle(node); return { x: box.x + parseFloat(style.paddingLeft), width: box.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) }; });
      expect(panel && section && Math.abs(panel.x + panel.width - section.x - section.width) < 2).toBeTruthy();
      await expect(stack.getByRole("heading", { name: "Stack", exact: true })).toHaveCSS("text-align", "left");
      expect(panel && section && Math.abs(panel.x - section.x) < 2).toBeTruthy();
      expect(details && panel && panel.y > details.y + details.height).toBeTruthy();
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
      if (width === 900) await page.screenshot({ path: ".artifacts/playwright/work-stack-medium.png", fullPage: true });
    }
    await page.setViewportSize({ width: 360, height: 800 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await page.screenshot({ path: ".artifacts/playwright/gallery-mobile.png", fullPage: true });
    await page.setViewportSize({ width: 900, height: 800 });
    await seedPortfolio("dense");
    await page.reload();
    const scroller = stack.locator("[data-work-stack]");
    const columns = scroller.locator(":scope > ul > li");
    await expect(columns.first()).toHaveAttribute("aria-label", "Linguaggi e markup");
    await expect(columns.filter({ has: page.locator('summary[aria-label="Cloud e infrastruttura"]') })).toHaveCount(1);
    await expect(columns.last()).toHaveAttribute("aria-label", "Sviluppo, test e CI");
    await expect(columns.last().locator(":scope > details > summary")).toHaveAttribute("aria-label", "Sviluppo, test e CI");
    for (const [category, expectedColumns] of [["Framework e runtime", [3, 2]], ["Librerie", [3, 3, 3]]] as const) {
      const positions = await columns.filter({ has: page.locator(`summary[aria-label="${category}"]`) }).locator(":scope > ul > li").evaluateAll(nodes => {
        const counts = new Map<number, number>();
        for (const node of nodes) {
          const box = node.getBoundingClientRect();
          counts.set(box.x, (counts.get(box.x) || 0) + 1);
        }
        return [...counts.values()];
      });
      expect(positions).toEqual(expectedColumns);
    }
    const language = columns.first().locator(":scope > details > summary");
    await language.scrollIntoViewIfNeeded();
    await language.focus();
    await expect(page.locator("[data-work-stack-label]")).toHaveText("Linguaggi e markup");
    await language.hover();
    await expect(page.locator("[data-work-stack-label]")).toHaveText("Linguaggi e markup");
    await language.click();
    await expect(columns.first().locator(":scope > details")).toHaveAttribute("open", "");
    await expect(page.locator("[data-work-stack-label]")).toHaveText("Linguaggi e markup");
    const frameworkItems = columns.nth(1).locator(":scope > ul summary");
    await frameworkItems.filter({ hasText: "Next.js" }).click();
    await frameworkItems.filter({ hasText: "Tailwind CSS" }).click();
    await expect(page.locator("[data-work-stack-label]")).toContainText("Tailwind CSS");
    const separatedName = stack.locator('summary[aria-label="React · DOM · Librerie"]');
    await separatedName.evaluate(async node => {
      node.closest("[data-work-stack]")!.querySelectorAll<HTMLDetailsElement>("details[open]").forEach(detail => { detail.open = false; });
      (node as HTMLElement).focus();
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    });
    await expect(page.locator("[data-work-stack-label]")).toContainText("React · DOM");
    await page.evaluate(() => window.scrollBy(0, 10));
    await expect(page.locator("[data-work-stack-label]")).toContainText("React · DOM");
    await expect(page.locator("[data-work-stack-label]")).toContainText("Librerie");
    await page.evaluate(() => window.scrollTo(0, 0));
    await language.focus();
    const languageItems = columns.first().locator(":scope > ul summary");
    await expect(languageItems).toHaveCount(2);
    const headerBox = await language.boundingBox();
    const itemBox = await languageItems.first().boundingBox();
    expect(headerBox && itemBox && itemBox.y > headerBox.y && Math.abs(itemBox.x - headerBox.x) < 1).toBeTruthy();
    for (const width of [640, 320]) {
      await page.setViewportSize({ width, height: 800 });
      await expect.poll(() => scroller.evaluate(node => node.scrollWidth <= node.clientWidth + 1 && node.scrollHeight <= node.clientHeight + 1)).toBe(true);
      await expect(scroller).not.toHaveAttribute("tabindex", "0");
      await expect(scroller.locator(":scope > ul")).toHaveCSS("flex-wrap", "wrap");
      const lastIcon = stack.locator("summary").last();
      await lastIcon.focus();
      const lastName = (await lastIcon.getAttribute("aria-label"))!.split(" · ")[0];
      await expect(page.locator("[data-work-stack-label]")).toContainText(lastName);
      await expect(lastIcon).toBeVisible();
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    const firstCategory = await columns.first().boundingBox();
    const lastCategory = await columns.last().boundingBox();
    expect(firstCategory && lastCategory && lastCategory.y > firstCategory.y).toBeTruthy();
    await seedPortfolio("empty");
    await page.reload();
    await expect(page.locator('[data-project-publication-status="empty"]')).toBeVisible();
    await expect(page.locator("iframe")).toHaveCount(0);
    await seedPortfolio("error");
    await page.reload();
    await expect(page.locator('[data-project-publication-status="error"]')).toBeVisible();
    await expect(page.locator("iframe")).toHaveCount(0);
  });
});

async function holdScripts(page: Page, path: string) {
  const scripts = Promise.withResolvers<void>();
  await page.route("**/*.js", async route => {
    await scripts.promise;
    await route.continue();
  });
  await page.goto(path, { waitUntil: "commit" });
  return scripts;
}

test("First activation during hydration preserves gallery, dialog and Journey focus", async ({ browser, page }, testInfo) => {
  await installOfflineReview(page.context(), "pages");
  await fixVisualDate(page);
  const mobilePage = await browser.newPage({
    baseURL: process.env.PLAYWRIGHT_BASE_URL, viewport: { width: 390, height: 844 },
    isMobile: true, hasTouch: true, reducedMotion: "reduce",
  });
  try {
    await installOfflineReview(mobilePage.context(), null);
    await fixVisualDate(mobilePage);
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const mobile of [true, false]) {
      const current = mobile ? mobilePage : page;
      const enlarge = current.getByRole("button", { name: "Enlarge preview", exact: true });
      const close = current.getByRole("button", { name: "Close preview", exact: true });
      for (const theme of mobile ? ["light", "dark"] as const : ["light", "dark", "forced"] as const) {
        await current.emulateMedia({ colorScheme: theme === "dark" ? "dark" : "light", forcedColors: theme === "forced" ? "active" : "none" });
        const scripts = await holdScripts(current, "/en/about?project=mstefan-dev");
        await enlarge.focus();
        if (mobile) await enlarge.tap();
        else await enlarge.press("Enter");
        scripts.resolve();
        await expect(current.locator("dialog:modal")).toBeVisible();
        await expect(close).toBeFocused();
        const name = `first-enlarge-${mobile ? "mobile-tap" : "desktop-keyboard"}-${theme}`;
        await current.screenshot({ path: testInfo.outputPath(`${name}-open.png`) });
        await current.keyboard.press("Escape");
        await expect(current.locator("dialog:modal")).toHaveCount(0);
        await expect(enlarge).toBeFocused();
        await current.screenshot({ path: testInfo.outputPath(`${name}-restored.png`) });
        await current.unroute("**/*.js");
      }
    }
    await page.emulateMedia({ forcedColors: "none" });
    for (const current of [mobilePage, page]) {
      const scripts = await holdScripts(current, "/en/about");
      const open = current.getByRole("button", { name: "Open search", exact: true });
      if (current === mobilePage) await open.tap();
      else await open.press("Enter");
      scripts.resolve();
      await expect(current.getByRole("searchbox", { name: "Search journey" })).toBeFocused();
      await current.unroute("**/*.js");
    }
    const next = mobilePage.getByRole("button", { name: "Next preview", exact: true });
    const controls = mobilePage.getByRole("group", { name: "Preview page", exact: true });

    for (const theme of ["light", "dark"] as const) {
      await mobilePage.emulateMedia({ colorScheme: theme });
      const capture = (state: string) => mobilePage.screenshot({ path: testInfo.outputPath(`work-media-first-${state}-${theme}.png`) });
      for (const input of ["tap", "keyboard"] as const) {
        const scripts = await holdScripts(mobilePage, "/en/about?project=mstefan-dev");
        await expect(controls).toContainText("1 / 3");
        await next.focus();
        await expect(next).toBeFocused();
        if (input === "tap") {
          await capture("tap-before-hydration");
          await next.tap();
        } else {
          await next.press("Enter");
        }
        scripts.resolve();
        await expect(controls).toContainText("2 / 3");
        await expect(next).toBeFocused();
        await expect(mobilePage.locator("[data-media-preview] img")).toBeVisible();
        await capture(`${input}-after-replay`);
        await next.tap();
        await expect(controls).toContainText("3 / 3");
        await mobilePage.unroute("**/*.js");
      }
    }

    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      const scripts = await holdScripts(page, "/en/about");
      const project = page.locator("nav [data-entry] button").filter({ hasText: "mstefan.dev" });
      await project.focus();
      await expect(project).toBeFocused();
      await expect(project).toHaveAttribute("aria-pressed", "false");
      await page.screenshot({ path: testInfo.outputPath(`stack-journey-selection-before-hydration-${theme}.png`) });
      await project.press("Enter");
      scripts.resolve();
      await expect(project).toHaveAttribute("aria-pressed", "true");
      await expect(project).toBeFocused();
      await expect(page.locator("#selected-work-title")).toHaveText("mstefan.dev");
      await page.screenshot({ path: testInfo.outputPath(`stack-journey-selection-after-replay-${theme}.png`) });
      await page.unroute("**/*.js");
    }
  } finally {
    await mobilePage.close();
  }
});

test("Gmail signature icons load at native size on light and dark backgrounds", async ({ page, baseURL }, testInfo) => {
  const icons = ["github", "linkedin", "x"];
  const origin = new URL(baseURL!).origin;
  // Gmail's Work signature uses these URLs for new messages and replies from the work aliases.
  // The portfolio itself has no rendered references to this legacy asset directory.
  for (const icon of icons) {
    const response = await page.request.get(`${origin}/assets/icons/24px/${icon}.png`);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toContain("image/png");
    expect(await response.body()).toEqual(await readFile(`public/assets/icons/24px/${icon}.png`));
  }
  await page.setViewportSize({ width: 640, height: 240 });
  await page.setContent(`<body style="margin:0;font:14px system-ui">${["light", "dark"].map(theme =>
    `<section style="padding:20px;background:${theme === "light" ? "#fff" : "#111"};color:${theme === "light" ? "#111" : "#fff"}"><div>Gmail signature · ${theme} · native 24×24</div><div style="display:flex;gap:40px;margin-top:16px">${icons.map(icon =>
      `<div><img alt="${icon}" width="24" height="24" src="${origin}/assets/icons/24px/${icon}.png"><span style="margin-left:8px">${icon}</span></div>`).join("")}</div></section>`).join("")}</body>`);
  await expect.poll(() => page.locator("img").evaluateAll(images => images.every(image =>
    (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth === 24 && (image as HTMLImageElement).naturalHeight === 24))).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("gmail-signature-icons-native-light-dark.png") });
});
