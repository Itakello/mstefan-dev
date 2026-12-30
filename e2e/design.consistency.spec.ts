import { seedPortfolio } from "./portfolio-fixture";
import { expectAccessible } from "./accessibility";
import { expect, test, type Locator, type Page, type TestInfo, type APIRequestContext } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { installOfflineReview } from "./offline-review";
import { checkThemeReload, expectDrawnIcons, fixVisualDate, stablePage } from "./visual-ready";

async function expectIconLinkColors(page: Page, icons: Locator, theme: "light" | "dark") {
  const neutral = theme === "light" ? "rgba(0, 0, 0, 0.65)" : "rgba(255, 255, 255, 0.65)";
  const active = theme === "light" ? "rgb(0, 0, 0)" : "rgb(255, 255, 255)";
  for (const icon of await icons.all()) {
    const link = icon.locator("xpath=ancestor::a");
    await expect(icon).toHaveCSS("color", neutral);
    expect(await icon.evaluate(node => {
      for (let parent: Element | null = node; parent; parent = parent.parentElement) {
        if (getComputedStyle(parent).opacity !== "1") return false;
        if (parent.tagName === "A") break;
      }
      return true;
    })).toBe(true);
    await link.hover();
    await expect(icon).toHaveCSS("color", active);
    await page.mouse.move(0, 0);
    await page.keyboard.press("Tab");
    await link.focus();
    await expect(link).toBeFocused();
    await expect(icon).toHaveCSS("color", active);
    await link.press("Tab");
    await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  }
}

async function expectTransparentBadges(page: Page) {
  const badges = page.locator(".stack-badge-icon:visible");
  await expect.poll(() => badges.count()).toBeGreaterThan(0);
  for (const badge of await badges.all()) {
    await expectDrawnIcons(badge.locator("svg"));
    await expect(badge).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(badge).toHaveCSS("border-top-width", "0px");
  }
}

async function compareScreenshot(target: Page | Locator, name: string, testInfo: TestInfo, options: NonNullable<Parameters<Page["screenshot"]>[0]>, maxDiffPixels: number) {
  await target.screenshot({ ...options, path: testInfo.outputPath(name) });
  await expect.soft(target).toHaveScreenshot(name, { ...options, maxDiffPixels });
}

function journey(page: Page) {
  return page.getByRole("navigation", { name: "Experience and projects", exact: true });
}

async function openJourney(page: Page, locale = "en") {
  const expand = page.getByRole("button", { name: locale === "it" ? "Espandi percorso" : "Expand journey", exact: true });
  if (await expand.isVisible()) await expand.click();
}

async function authenticateCareerFixture(request: APIRequestContext) {
  const credentials = { email: "visual-career@example.invalid", password: careerFixturePassword };
  const login = await request.post("/api/users/login", { data: credentials });
  if (login.ok()) return;
  expect((await request.post("/api/users/first-register", { data: credentials })).status()).toBe(200);
}

const modes = [
  { name: "desktop", width: 1280, height: 900 },
  { name: "mobile", width: 390, height: 844 },
];

test.beforeEach(async ({ context, page }) => {
  await installOfflineReview(context);
  await fixVisualDate(page);
});

test("academic titles fit the timeline and localized share cards", async ({ page, request }, testInfo) => {
  await authenticateCareerFixture(request);
  const entries = [
    { branchName: "education/trento-bachelor", company: "Università di Trento", en: "Bachelor’s in Computer Science", it: "Laurea in Informatica", startDate: "2019-09-01", endDate: "2022-09-01" },
    { branchName: "education/trento-master", company: "Università di Trento", en: "Master’s in AI", it: "Magistrale in IA", startDate: "2022-09-01", endDate: "2025-03-01" },
    { branchName: "research/amsterdam", company: "University of Amsterdam", en: "Thesis Research in NLP", it: "Ricerca di tesi in NLP", startDate: "2024-09-01", endDate: "2024-12-01" },
    { branchName: "education/segato", company: "ITIS G. Segato", en: "Technical and Professional Institute Diploma, Computer Science", it: "Diploma di istituto tecnico professionale, Informatica", place: "Belluno, IT", startDate: "2014-09-01", endDate: "2019-07-01" },
  ];
  const concurrentJobs = Array.from({ length: 5 }, (_, index) => ({
    branchName: `work/overlap-${index}`, company: "Example organisation", role: "Engineer", startDate: "2019-01-01", endDate: "2025-04-01",
  }));

  for (const locale of ["en", "it"] as const) {
    const original = await request.get(`/api/globals/career?locale=${locale}&draft=false`);
    expect(original.status()).toBe(200);
    const { jobs } = await original.json();
    const publish = (value: unknown) => request.post(`/api/globals/career?locale=${locale}&publishSpecificLocale=${locale}`, { data: { jobs: value, _status: "published" } });
    try {
      const summary = locale === "en"
        ? "Computer programming workshop on microcontrollers, microprocessor architecture and programmable communication networks, with demonstrations of embedded software and hardware."
        : "Laboratorio di programmazione dei microcontrollori, architettura dei microprocessori e comunicazione tra componenti elettronici con dimostrazioni di sistemi programmabili.";
      const academicJobs = entries.map(({ en, it, ...entry }) => ({
        ...entry, role: locale === "en" ? en : it, summary: entry.branchName === "education/segato" ? summary : undefined,
      }));
      expect((await publish([...academicJobs, ...concurrentJobs])).status()).toBe(200);
      for (const [kind, slug] of [["experience", "segato"], ["experience", "trento-master"], ["project", "llm-interaction-simulator"]]) {
        const response = await request.get(`/${locale}/about/share-image?${kind}=${slug}`);
        expect(response.status()).toBe(200);
        expect(response.headers()["content-type"]).toContain("image/png");
        const image = await response.body();
        expect([image.readUInt32BE(16), image.readUInt32BE(20)]).toEqual([1200, 630]);
        await writeFile(testInfo.outputPath(`share-${kind}-${slug}-${locale}.png`), image);
      }
      for (const width of [320, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        expect((await page.goto(`/${locale}/about`))?.status()).toBe(200);
        await stablePage(page);
        for (const entry of entries) {
          await openJourney(page, locale);
          const nav = page.getByRole("navigation", { name: locale === "it" ? "Esperienze e progetti" : "Experience and projects" });
          const row = nav.locator("li[data-entry] button", { hasText: entry.branchName });
          await row.click();
          const title = row.getByText(entry[locale], { exact: true });
          const subtitle = row.getByText(entry.company, { exact: true });
          const heading = page.locator("#career-story article header");
          const organization = heading.getByText(entry.company, { exact: true });
          await expect(heading.getByRole("heading", { level: 2 })).toHaveText(entry[locale]);
          await expect(row.locator(".career-tag")).toHaveText(entry.branchName);

          await expect(organization.locator("svg.lucide-building2")).toHaveAttribute("aria-hidden", "true");
          for (const target of [row, heading.locator("h2")]) {
            const mark = entry.branchName === "research/amsterdam" ? "uva" : entry.branchName === "education/segato" ? "segato" : "unitn";
            await expect(target.locator("svg.lucide-building2")).toHaveCount(0);
            const logo = target.locator("img");
            await expect(logo).toHaveAttribute("alt", "");
            await expect(logo).toHaveAttribute("src", `/journey/${mark}.png`);
          }
          const calendar = heading.locator("svg.lucide-calendar-days");
          await expect(calendar).toHaveAttribute("aria-hidden", "true");
          const dates = calendar.locator("..");
          const timelineDates = row.getByText(await dates.innerText(), { exact: true });
          await expect(timelineDates).toBeAttached();
          await expect(timelineDates).toHaveCSS("font-family", /monospace/);
          expect((await subtitle.boundingBox())!.y).toBeLessThan((await timelineDates.boundingBox())!.y);
          if (entry.place) {
            await expect(row.getByText(entry.place, { exact: true })).toHaveCount(0);
            const location = heading.getByText(entry.place, { exact: true });
            await expect(location.locator("svg.lucide-map-pin")).toHaveAttribute("aria-hidden", "true");
            await expect(dates).toHaveText(locale === "it" ? "Set 2014 – Lug 2019" : "Sep 2014 – Jul 2019");
            if (width === 1280) {
              const organizationBox = (await organization.boundingBox())!;
              expect((await location.boundingBox())!.y).toBeCloseTo(organizationBox.y);
              expect((await dates.boundingBox())!.y).toBeCloseTo(organizationBox.y);
            }
          }
          await openJourney(page, locale);
          await expect(title).toBeVisible();
          await expect(subtitle).toBeVisible();
          expect((await title.boundingBox())!.y).toBeLessThan((await subtitle.boundingBox())!.y);
          for (const label of [title, subtitle, timelineDates]) {
            const textOverflow = await label.evaluate((element) => {
              const row = element.closest("button")!;
              const range = document.createRange();
              range.selectNodeContents(element);
              const text = range.getBoundingClientRect();
              const bounds = row.getBoundingClientRect();
              return Math.max(bounds.left - text.left, text.right - bounds.right, bounds.top - text.top, text.bottom - bounds.bottom);
            });
            expect(textOverflow, `${locale} at ${width}px: ${await label.innerText()} fits inside its timeline row`).toBeLessThanOrEqual(0);
          }
        }
        const concurrent = page.locator("li[data-entry] button", { hasText: "work/overlap-" });
        await expect(concurrent).toHaveCount(concurrentJobs.length);
        const bounds = await concurrent.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
        for (let index = 1; index < bounds.length; index++) {
          expect(bounds[index].top).toBeGreaterThanOrEqual(bounds[index - 1].bottom - 0.5);
        }
        await page.screenshot({ path: testInfo.outputPath(`academic-timeline-${locale}-${width}.png`), fullPage: true, animations: "disabled" });
      }
    } finally {
      expect((await publish(jobs)).status()).toBe(200);
    }
  }
});

test("career graph captures stay identical across wall dates while timers run", async ({ page, request }, testInfo) => {
  await authenticateCareerFixture(request);
  const original = await request.get("/api/globals/career?locale=en&draft=false");
  expect(original.status()).toBe(200);
  const { jobs } = await original.json();
  const publish = (value: unknown) => request.post("/api/globals/career?locale=en&publishSpecificLocale=en", { data: { jobs: value, _status: "published" } });
  try {
    expect((await publish([{ branchName: "work/ongoing-visual-fixture", company: "Visual fixture", role: "Engineer", startDate: "2024-01-01", ongoing: true, color: "#1267ab" }])).status()).toBe(200);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
    const captures: Buffer[] = [];
    for (const time of ["2026-09-10T12:00:00Z", "2026-11-10T12:00:00Z"]) {
      await page.clock.setFixedTime(time);
      await page.goto("/en/about");
      await stablePage(page);
      const graph = journey(page);
      await fixVisualDate(page);
      await page.reload();
      await stablePage(page);
      const centerY = (selector: string) => graph.locator(selector).evaluate(element => {
        const { top, height } = element.getBoundingClientRect();
        return top + height / 2;
      });
      const head = await centerY("[data-career-branch] [data-career-head]");
      const title = await centerY('li[data-entry] button:has-text("work/ongoing-visual-fixture") strong');
      expect(Math.abs(head - title)).toBeLessThan(1);
      captures.push(await graph.screenshot({ animations: "disabled" }));
      expect(await page.evaluate(() => new Promise<boolean>(resolve => setTimeout(() => resolve(true), 10)))).toBe(true);
    }
    expect(captures[0].equals(captures[1])).toBe(true);
    await writeFile(testInfo.outputPath("career-fixed-date.png"), captures[0]);
  } finally {
    expect((await publish(jobs)).status()).toBe(200);
  }
});

test("official Iconify API fallbacks return the same pinned artwork offline", async ({ page }) => {
  await page.goto("/en/about");
  const artwork = await page.evaluate(async () => Promise.all(
    ["api.iconify.design", "api.simplesvg.com", "api.unisvg.com"].map(async host => {
      const response = await fetch(`https://${host}/simple-icons.json?icons=github`);
      if (!response.ok) throw new Error(`Icon fixture failed: ${host}`);
      return response.json();
    }),
  ));
  expect(artwork[0].icons.github.body).toContain("<path");
  expect(artwork[1]).toEqual(artwork[0]);
  expect(artwork[2]).toEqual(artwork[0]);
});

test("Experience fits the desktop viewport and uses page scroll on narrow or short screens", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/en/about");
  await stablePage(page);
  const timeline = journey(page);
  const details = page.locator("#journey-detail");
  const footer = page.getByRole("contentinfo");
  const pageOverflow = () => page.evaluate(() => document.documentElement.scrollHeight - document.documentElement.clientHeight);
  await expect(footer).toBeInViewport({ ratio: 1 });
  expect(await pageOverflow()).toBe(0);
  await expect(timeline).toHaveCSS("overflow-y", "auto");
  await details.hover();
  await page.mouse.wheel(0, 160);
  await expect.poll(() => details.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  const detailTop = await details.evaluate(element => element.scrollTop);
  const filter = page.getByRole("button", { name: /^Filter journey/ });
  const choices = page.getByRole("group", { name: "Filter journey" });
  await filter.click();
  await choices.getByRole("button", { name: "Projects", exact: true }).click();
  await expect(filter).toHaveAccessibleName("Filter journey · Projects");
  await expect(page.locator("#career-story")).toBeVisible();
  expect(await details.evaluate(element => element.scrollTop)).toBe(detailTop);
  await expect(choices).toBeVisible();
  await choices.getByRole("button", { name: "All", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(footer).toBeInViewport({ ratio: 1 });
  for (const viewport of [{ width: 1280, height: 639 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    await expect(timeline).not.toHaveCSS("overflow-y", "auto");
    await expect(details).toHaveCSS("overflow-y", "visible");
    expect(await pageOverflow()).toBeGreaterThan(0);
    await footer.scrollIntoViewIfNeeded();
    await expect(footer.getByRole("link", { name: "Email" })).toBeInViewport({ ratio: 1 });
  }
});

for (const theme of ["light", "dark"] as const) {
  for (const locale of ["it", "en"]) {
    test(`${locale} ${theme}: keyboard focus on the logo before and after scrolling`, async ({ page }, testInfo) => {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "no-preference" });
      await page.addInitScript(value => localStorage.setItem("theme", value), theme);
      await page.goto(`/${locale}`);
      await stablePage(page);
      const header = page.getByRole("banner");
      const logo = header.getByRole("button", { name: locale === "it" ? "Fai girare il logo" : "Spin the logo" });
      for (const width of [1024, 320]) {
        await page.setViewportSize({ width, height: 560 });
        await header.getByRole("link", { name: /Massimo Stefan/ }).press("Tab");
        await expect(logo).toBeFocused();
        for (const offset of [0, 200]) {
          await page.evaluate(y => window.scrollTo({ top: y, behavior: "instant" }), offset);
          await expect(logo.locator("img:visible")).toHaveCSS("width", offset ? "34px" : "44px");
          const capture = async (mode: string) => {
            if (mode === "forced-colors") await expect(logo).toHaveCSS("outline-style", "solid");
            else await expect(logo).not.toHaveCSS("box-shadow", "none");
            await expect(logo).toBeInViewport({ ratio: 1 });
            await page.screenshot({
              path: testInfo.outputPath(`header-logo-${locale}-${width}-${offset}-${mode}.png`),
              clip: { x: 0, y: 0, width, height: 84 }, animations: "disabled",
            });
          };
          await capture(theme);
          if (theme === "light") {
            await page.emulateMedia({ forcedColors: "active" });
            await capture("forced-colors");
            await page.emulateMedia({ forcedColors: "none" });
          }
        }
      }
    });
  }

  test(`desktop ${theme}: theme icon during reload`, async ({ page }, testInfo) => {
    await checkThemeReload(page, theme, testInfo.outputPath(`header-desktop-before-hydration-${theme}.png`));
  });

  test(`desktop ${theme}: scrolled Home header and keyboard focus`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1024, height: 560 });
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "no-preference" });
    await page.addInitScript(value => localStorage.setItem("theme", value), theme);
    await page.goto("/it");
    await stablePage(page);
    const header = page.getByRole("banner");
    const home = header.getByRole("link", { name: "Home di Massimo Stefan" });
    const themeButton = header.getByRole("button", { name: "Cambia tema" });
    const capture = async (state: string) => {
      await page.evaluate(() => window.scrollTo(0, 200));
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
      await expect(header.locator(":focus-visible")).toBeVisible();
      await expect(header).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: testInfo.outputPath(`header-desktop-scrolled-${state}-${theme}.png`), animations: "disabled" });
    };
    await page.keyboard.press("Tab");
    await home.focus();
    await expect(home).toBeFocused();
    await capture("home-focus");
    await expect(header.locator("img:visible")).toHaveCSS("width", "34px");
    if (theme === "light") {
      await page.emulateMedia({ forcedColors: "active" });
      await expect(home).toHaveCSS("outline-style", "solid");
      await capture("home-focus-forced-colors");
      await page.emulateMedia({ forcedColors: "none" });
    }
    await themeButton.focus();
    await expect(themeButton).toBeFocused();
    await capture("theme-focus");
    await home.focus();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(header.locator("img:visible")).toHaveCSS("width", "44px");
    await capture("reduced-motion");
  });

  test(`mobile ${theme}: Journey focus and scrolled navigation`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 640 });
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.addInitScript(value => localStorage.setItem("theme", value), theme);
    await page.goto("/it/about");
    await stablePage(page);
    const capture = (state: string) => page.screenshot({
      path: testInfo.outputPath(`journey-mobile-${state}-${theme}.png`), animations: "disabled",
    });
    const toggle = page.locator("h1 button");
    await toggle.press("Enter");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await toggle.press("Escape");
    await expect(toggle).toBeFocused();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await capture("escape-focus");
    if (theme === "light") {
      await page.emulateMedia({ forcedColors: "active" });
      await expect(toggle).toHaveCSS("outline-style", "solid");
      await capture("escape-focus-forced-colors");
      await page.emulateMedia({ forcedColors: "none" });
    }
    const header = page.getByRole("banner");
    await header.getByRole("button", { name: "Apri navigazione" }).click();
    await expect(header.getByRole("navigation")).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 200));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(125);
    await expect(header).toHaveCSS("height", "68px");
    await capture("menu-reduced-motion");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await expect(header).toHaveCSS("height", "56px");
    await capture("menu-compact");
    const themeButton = header.getByRole("button", { name: "Cambia tema" });
    await header.getByRole("button", { name: "English", exact: true }).press("Tab");
    await expect(themeButton).toBeFocused();
    await expect(themeButton).not.toHaveCSS("box-shadow", "none");
    await capture("menu-theme-focus");
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`Footer labels at 640px and keyboard contact arrival in ${theme}`, async ({ page }, testInfo) => {
    await page.addInitScript(value => localStorage.setItem("theme", value), theme);
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    const footer = page.getByRole("contentinfo");
    const email = footer.getByRole("link", { name: "Email" });
    for (const locale of ["en", "it"]) {
      await page.setViewportSize({ width: 640, height: 800 });
      await page.goto(`/${locale}/about`);
      await stablePage(page);
      await expectDrawnIcons(footer.locator("a svg"));
      await footer.scrollIntoViewIfNeeded();
      await expect(footer.getByRole("link", { name: "Instagram" })).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: testInfo.outputPath(`contact-footer-640-${locale}-${theme}.png`) });
    }
    const mode = theme === "light" ? "desktop" : "mobile";
    await page.setViewportSize({ width: mode === "desktop" ? 1280 : 390, height: 800 });
    for (const forcedColors of ["none", "active"] as const) {
      await page.emulateMedia({ forcedColors });
      await page.goto(mode === "desktop" ? "/en/about" : "/it/about");
      await stablePage(page);
      await email.focus();
      await email.press("Enter");
      const contact = page.locator("#home-contact");
      await expect(contact).toBeFocused();
      const field = contact.locator('input[name="email"]');
      await expect(field).toBeInViewport({ ratio: 1 });
      const prefix = `contact-keyboard-${mode}-${forcedColors}`;
      await page.screenshot({ path: testInfo.outputPath(`${prefix}-arrival.png`) });
      await page.keyboard.press("Tab");
      await expect(field).toBeFocused();
      await page.screenshot({ path: testInfo.outputPath(`${prefix}-next-tab.png`) });
    }
  });
}

for (const mode of modes) {
  for (const theme of ["light", "dark"] as const) {
    test(`${mode.name} ${theme}: Home, unified Journey and footer remain consistent`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: mode.width, height: mode.height });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      await page.addInitScript(value => localStorage.setItem("theme", value), theme);
      await page.goto("/en/about?project=llm-interaction-simulator");
      await expect(page.getByRole("heading", { name: "Journey", exact: true })).toBeVisible();
      if (theme === "dark") await expect(page.locator("html")).toHaveClass(/\bdark\b/);
      else await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
      await stablePage(page);
      await expect(page.locator('[data-document-stage][aria-busy="true"]')).toHaveCount(0);
      const workGitHub = page.getByRole("link", { name: "Source code", exact: true }).locator('[data-brand-icon="github"]');
      await expectDrawnIcons(workGitHub);
      await expectIconLinkColors(page, page.getByRole("region", { name: "Resources", exact: true }).locator("a svg"), theme);
      const githubShape = await workGitHub.innerHTML();
      await expect(page.locator('footer [data-brand-icon="github"]')).toHaveJSProperty("innerHTML", githubShape);
      await openJourney(page);
      const picker = journey(page);
      await expect(picker.locator("li[data-entry] button", { hasText: "The Karakal Times" })).toBeVisible();
      await expect(picker.locator("li[data-entry] button", { hasText: "LLM Interaction Simulator" })).toBeVisible();
      await picker.locator("li[data-entry] button", { hasText: "The Karakal Times" }).click();
      await expect(page).toHaveURL(/\?project=the-karakal-times$/);
      await page.goBack();
      await expect(page.locator("#selected-work-title")).toHaveText("LLM Interaction Simulator");
      await page.goForward();
      await expect(page.locator("#selected-work-title")).toHaveText("The Karakal Times");
      await page.reload();
      await expect(page.locator("#selected-work-title")).toHaveText("The Karakal Times");
      await expectTransparentBadges(page);
      await stablePage(page);
      const footer = page.getByRole("contentinfo");
      const footerHeight = () => footer.evaluate(node => node.getBoundingClientRect().height);
      const sharedFooterHeight = await footerHeight();
      await expectAccessible(page, testInfo, `work-${mode.name}-${theme}`);
      await page.evaluate(() => window.scrollTo(0, 0));
      await compareScreenshot(page, `work-${mode.name}-${theme}.png`, testInfo, {
        fullPage: true, animations: "disabled",
      }, 100);
      await page.goto("/en/about");
      await expect(page.getByRole("heading", { level: 2, name: "Software Engineer" })).toBeVisible();
      await stablePage(page);
      await expect(journey(page).locator("svg[data-career-graph]")).toBeVisible();
      await expectAccessible(page, testInfo, `about-${mode.name}-${theme}`);
      await compareScreenshot(page, `about-${mode.name}-${theme}.png`, testInfo, {
        fullPage: true, animations: "disabled",
      }, 100);
      expect(await footerHeight()).toBe(sharedFooterHeight);
      await footer.scrollIntoViewIfNeeded();
      await compareScreenshot(footer, `footer-${mode.name}-${theme}.png`, testInfo, {
        animations: "disabled",
      }, 20);
      for (const brand of ["github", "linkedin", "x", "instagram"]) {
        const icon = footer.locator(`[data-brand-icon="${brand}"]`);
        await expectDrawnIcons(icon);
        const link = icon.locator("..");
        await expect(link).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      }
      await expectIconLinkColors(page, footer.locator("svg"), theme);
      await seedPortfolio("publication");
      await page.goto("/en");
      const featured = page.locator("main [data-featured-work]");
      await expect(featured).toHaveCount(3);
      await expect(featured.nth(1)).toHaveAttribute("href", "/en/about?project=plantalot");
      await expect(featured.last()).toHaveAttribute("href", "/en/about?project=llm-interaction-simulator");
      await expect(featured.first()).toHaveAttribute("href", "/en/about?project=the-karakal-times");
      await stablePage(page);
      expect(await footerHeight()).toBe(sharedFooterHeight);
      await expect(page.getByRole("button", { name: "Full journey ↗", exact: true })).toHaveCSS("color", theme === "dark" ? "rgb(199, 146, 252)" : "rgb(143, 43, 243)");
      await expectAccessible(page, testInfo, `home-${mode.name}-${theme}`);
      await compareScreenshot(page, `home-${mode.name}-${theme}.png`, testInfo, {
        fullPage: true, animations: "disabled",
      }, 100);
      if (mode.name === "mobile") {
        const textOnlyCard = featured.last();
        await expect(textOnlyCard.locator("img")).toHaveCount(0);
        const cardWidth = (await textOnlyCard.boundingBox())!.width;
        const copyWidth = (await textOnlyCard.locator(":scope > span").last().boundingBox())!.width;
        expect(copyWidth, "A project without artwork keeps its text at the full card width").toBeGreaterThan(cardWidth * .8);
      }
      const portrait = page.locator(".home-portrait img");
      await expect(portrait).toBeVisible();
      const photo = (await portrait.boundingBox())!;
      expect(photo.height).toBeGreaterThan(photo.width);
      const portraitFrame = portrait.locator("..");
      await expect(page.locator(".home-layout > header")).not.toContainText(/software engineer/i);
      expect((await portraitFrame.boundingBox())!.width).toBeGreaterThan(mode.name === "mobile" ? 100 : 160);
      const radius = await portraitFrame.evaluate(node => parseFloat(getComputedStyle(node).borderTopLeftRadius));
      expect(radius).toBeGreaterThan(0);
      expect(radius).toBeLessThan(photo.width / 2);
      const header = page.getByRole("banner");
      await expect(header.getByText("Massimo Stefan", { exact: true })).toBeVisible();
      await expect(header.locator("img[src='/icon-light.png'], img[src='/icon.png']")).toHaveCount(2);
      await expect(page.locator(".home-layout > header").getByText("Massimo Stefan", { exact: true })).toHaveCount(0);
      const contact = page.getByRole("button", { name: "Let's talk", exact: true });
      await contact.click();
      const email = page.getByLabel("Your email");
      const message = page.getByLabel("Message", { exact: true });
      await expect(email).toBeVisible();
      await expect(message).toBeVisible();
      await expectAccessible(page, testInfo, `contact-${mode.name}-${theme}`);
      await page.screenshot({ path: testInfo.outputPath(`contact-${mode.name}-${theme}.png`) });
      const send = page.getByRole("button", { name: "Send", exact: true });
      if (mode.name === "desktop" && theme === "light") {
        await email.fill("unavailable@example.test");
        await message.fill("I would like to discuss a project.");
        await send.click();
        await expect(page.getByRole("status")).toContainText("Your message could not be sent.");
        await expect(message).toHaveValue("I would like to discuss a project.");
      }
      await email.fill("visitor@example.test");
      await message.fill("I would like to discuss a project.");
      await send.click();
      await expect(page.getByRole("status")).toHaveText("Thanks, your message was sent.");
      const delivery = JSON.parse(await readFile(process.env.VISUAL_CONTACT_OUTBOX!, "utf8"));
      expect(delivery).toMatchObject({
        to: "me@mstefan.dev", reply_to: "visitor@example.test",
        text: "From: visitor@example.test\n\nI would like to discuss a project."
      });
      await contact.click();
      await expect(contact).toHaveAttribute("aria-expanded", "false");
    });
  }
}

const careerFixturePassword = process.env.VISUAL_CAREER_PASSWORD ?? randomBytes(24).toString("base64url");
const completedCareerJobs = [
  { branchName: "work/amazon", company: "Amazon", role: "Software Development Engineer I", startDate: "2022-01-01", endDate: "2024-01-01", ongoing: false, summary: "Completed work experience for visual review.", color: "#c77835" },
  { branchName: "research/test-lab", company: "Test Lab", role: "Researcher", startDate: "2023-04-01", endDate: "2023-12-01", ongoing: false, summary: "Nearby branch endpoint for visual review.", color: "#1267ab" },
  { branchName: "education/test-university", company: "Test University", role: "Qualification", startDate: "2014-01-01", endDate: "2023-01-01", ongoing: false, summary: "Completed education experience for visual review.", color: "#1267ab" },
];


for (const theme of ["light", "dark"] as const) {
  test(`desktop ${theme}: completed experiences retain dates, selection and history`, async ({ page, request }, testInfo) => {
    await authenticateCareerFixture(request);
    const original = await request.get("/api/globals/career?locale=en&draft=false");
    expect(original.status()).toBe(200);
    const { jobs } = await original.json();
    const publish = (value: unknown) => request.post("/api/globals/career?locale=en&publishSpecificLocale=en", { data: { jobs: value, _status: "published" } });
    try {
      expect((await publish(completedCareerJobs)).status()).toBe(200);
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      await page.addInitScript(value => localStorage.setItem("theme", value), theme);
      await page.goto("/en/about");
      await stablePage(page);
      const career = journey(page);
      const row = career.locator("li[data-entry] button", { hasText: "work/amazon" });
      await expect(row.getByText("Jan 2022 – Jan 2024", { exact: true })).toBeVisible();
      await expect(career.getByText("Dates not provided", { exact: true })).toHaveCount(0);
      const capture = (state: string) => career.screenshot({ path: testInfo.outputPath(`career-completed${state}-desktop-${theme}.png`), animations: "disabled" });
      await capture("");
      await row.focus();
      await expect(row).toBeFocused();
      await row.press("Enter");
      await expect(row).toHaveAttribute("aria-pressed", "true");
      await expect(page.locator("#career-story h2")).toHaveText("Software Development Engineer I");
      await expect(page).toHaveURL(/\?experience=amazon$/);
      await expect(page).toHaveTitle("Software Development Engineer I · Amazon · Massimo Stefan");
      await capture("-selection");
      const research = career.locator("li[data-entry] button", { hasText: "research/test-lab" });
      await research.click();
      await expect(page.locator("#career-story h2")).toHaveText("Researcher");
      await expect(page).toHaveURL(/\?experience=test-lab$/);
      await expect(page).toHaveTitle(/^Researcher · /);
      await page.goBack();
      await expect(row).toHaveAttribute("aria-pressed", "true");
      await page.goForward();
      await page.reload();
      await expect(research).toHaveAttribute("aria-pressed", "true");
      await career.locator("button", { hasText: "master" }).click();
      await expect(page).toHaveURL(/\/en\/about$/);
      await page.setViewportSize({ width: 390, height: 844 });
      await openJourney(page);
      await expect(research).toBeVisible();
      await research.click();
      await expect(page.getByRole("button", { name: "Expand journey", exact: true })).toHaveAttribute("aria-expanded", "false");
      await expect(page.locator("#career-story h2")).toHaveText("Researcher");
      await expect(page.locator("#career-story h2")).toBeInViewport();
      expect((await publish([])).status()).toBe(200);
      await page.reload();
      await openJourney(page);
      await expect(career.locator("li[data-entry] button", { hasText: "work/amazon" })).toHaveCount(0);
      await expect(career.locator("button", { hasText: "master" })).toBeVisible();
    } finally {
      expect((await publish(jobs)).status()).toBe(200);
    }
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`320px ${theme}: integrated Journey wraps dense Stack and keeps focused Italian labels visible`, async ({ page }, testInfo) => {
    await seedPortfolio("dense");
    await page.setViewportSize({ width: 320, height: 844 });
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.addInitScript(value => localStorage.setItem("theme", value), theme);
    await page.goto("/it/about?project=mstefan-dev");
    await expect(page.locator("#selected-work-title")).toHaveText("mstefan.dev");
    await stablePage(page);

    const stack = page.locator("[data-work-stack]");
    const groups = stack.locator(":scope > ul > li");
    const resources = page.getByRole("region", { name: "Risorse", exact: true });
    await expect(groups).toHaveCount(7);
    await expect(stack.locator(".stack-badge-icon")).toHaveCount(22);
    await expectTransparentBadges(page);
    expect(await groups.evaluateAll(nodes => new Set(nodes.map(node => Math.round(node.getBoundingClientRect().top))).size), "Categories wrap into multiple rows inside Journey at 320px").toBeGreaterThan(1);
    for (const group of await groups.all()) {
      const columns = await group.locator(":scope > ul > li").evaluateAll(nodes => {
        const counts = new Map<number, number>();
        for (const node of nodes) {
          const left = Math.round(node.getBoundingClientRect().left);
          counts.set(left, (counts.get(left) ?? 0) + 1);
        }
        return [...counts.values()];
      });
      expect(Math.max(...columns), "Each technology column has at most four logos").toBeLessThanOrEqual(4);
    }
    expect(await stack.evaluate(node => ({ overflow: getComputedStyle(node).overflowY, clipped: node.scrollHeight > node.clientHeight + 1 }))).toEqual({ overflow: "visible", clipped: false });
    await expect(resources).toBeVisible();
    expect((await resources.boundingBox())!.y).toBeGreaterThanOrEqual((await stack.boundingBox())!.y + (await stack.boundingBox())!.height);
    await page.screenshot({ path: testInfo.outputPath(`stack-journey-dense-320-${theme}.png`), fullPage: true, animations: "disabled" });

    const label = page.locator("[data-work-stack-label]");
    const category = stack.locator('summary[data-stack-name="Cloud e infrastruttura"]:not([data-stack-category])');
    const technology = stack.locator('summary[data-stack-name="GitHub Actions"][data-stack-category="Cloud e infrastruttura"]');
    const expectLabelInsideViewport = async () => {
      await expect(label).toBeVisible();
      const bounds = (await label.boundingBox())!;
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(page.viewportSize()!.width);
      expect(bounds.y).toBeGreaterThanOrEqual(0);
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(page.viewportSize()!.height);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    };
    await category.scrollIntoViewIfNeeded();
    await page.keyboard.press("Tab");
    await category.focus();
    await expect(category).toBeFocused();
    await expect(label).toHaveText("Cloud e infrastruttura");
    await expectLabelInsideViewport();
    await page.screenshot({ path: testInfo.outputPath(`stack-journey-category-focus-it-320-${theme}.png`), animations: "disabled" });

    await technology.focus();
    await expect(technology).toBeFocused();
    await expect(label).toContainText("GitHub Actions");
    await expect(label).toContainText("Cloud e infrastruttura");
    const originalTop = (await technology.boundingBox())!.y;
    await page.evaluate(() => window.scrollBy(0, 24));
    await expect.poll(async () => (await technology.boundingBox())!.y).toBeLessThan(originalTop);
    await expectLabelInsideViewport();
    await page.setViewportSize({ width: 360, height: 760 });
    await expect(technology).toBeFocused();
    await expectLabelInsideViewport();
    await page.setViewportSize({ width: 320, height: 844 });
    await expect(technology).toBeFocused();
    await expectLabelInsideViewport();
    await page.screenshot({ path: testInfo.outputPath(`stack-journey-technology-focus-it-scrolled-resized-320-${theme}.png`), animations: "disabled" });

    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce", forcedColors: "active" });
    await expect(technology).toBeFocused();
    await expectLabelInsideViewport();
    await expect(technology).toHaveCSS("outline-style", "solid");
    await page.screenshot({ path: testInfo.outputPath(`stack-journey-forced-colors-focus-it-320-${theme}.png`), animations: "disabled" });
    await resources.scrollIntoViewIfNeeded();
    await expect(resources.getByRole("link", { name: "Codice sorgente", exact: true })).toBeInViewport();
  });
}

for (const width of [1024, 390]) {
  test(`manual theme reveal at ${width}px preserves keyboard focus`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 640 });
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });
    await page.goto("/en");
    await stablePage(page);
    await expect(page.locator("button[aria-controls=site-navigation]")).toBeEnabled();
    if (width === 390) await page.getByRole("button", { name: "Open navigation" }).press("Enter");
    const toggle = page.getByRole("button", { name: "Toggle theme" });
    await page.keyboard.press("Tab");
    await toggle.focus();
    const capture = async (state: string, animations: "allow" | "disabled" = "allow") => {
      await expect(toggle).toBeFocused();
      await expect(page.locator("header :focus-visible")).toBeVisible();
      await page.screenshot({ animations, path: testInfo.outputPath(`theme-reveal-${width}-${state}.png`) });
    };

    for (const theme of ["dark", "light"]) {
      await capture(`to-${theme}-before`);
      const pause = await page.addStyleTag({ content: `
        ::view-transition-old(root), ::view-transition-new(root) { animation-play-state: paused; }
      ` });
      await toggle.press("Enter");
      await page.waitForFunction(() => document.documentElement.matches(":active-view-transition"));
      await page.waitForFunction(() => document.getAnimations().some(a => a.playState === "paused"));
      await page.evaluate(() => {
        for (const animation of document.getAnimations()) {
          if (animation.playState === "paused") animation.currentTime = Number(animation.effect?.getComputedTiming().endTime) / 2;
        }
      });
      await capture(`to-${theme}-mid`);
      await pause.evaluate(node => node.parentNode!.removeChild(node));
      await page.waitForFunction(() => !document.documentElement.matches(":active-view-transition"));
      await expect(toggle).toHaveAttribute("aria-pressed", String(theme === "dark"));
      await capture(`to-${theme}-settled`);
    }

    for (const mode of ["reduced-motion", "forced-colors"]) {
      await page.emulateMedia({ reducedMotion: mode === "reduced-motion" ? "reduce" : "no-preference", forcedColors: mode === "forced-colors" ? "active" : "none" });
      await toggle.press("Enter");
      await expect(toggle).toHaveAttribute("aria-pressed", String(mode === "reduced-motion"));
      await expect(page.locator(":active-view-transition")).toHaveCount(0);
      await capture(mode, "disabled");
    }
  });
}
