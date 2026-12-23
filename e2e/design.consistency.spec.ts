import { expectAccessible } from "./accessibility";
import { expect, test, type Locator, type Page, type TestInfo, type APIRequestContext } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { installOfflineReview } from "./offline-review";
import { expectDrawnIcons, fixVisualDate, stablePage } from "./visual-ready";

async function saveInteractionStates(page: Page, path: string, captures: Buffer[]) {
  // Keep the native pixels of each state together within the reviewer's 160-image limit.
  const png = await page.evaluate(async sources => {
    const images = await Promise.all(sources.map(async source => {
      const image = new Image();
      image.src = "data:image/png;base64," + source;
      await image.decode();
      return image;
    }));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(...images.map(image => image.width));
    canvas.height = images.reduce((height, image) => height + image.height, 0);
    const context = canvas.getContext("2d")!;
    let top = 0;
    for (const image of images) {
      context.drawImage(image, 0, top);
      top += image.height;
    }
    return canvas.toDataURL().split(",")[1];
  }, captures.map(image => image.toString("base64")));
  await writeFile(path, Buffer.from(png, "base64"));
}

async function expectIconLinkColors(page: Page, icons: Locator, theme: "light" | "dark", captures: Buffer[]) {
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
    const capture = async () => {
      if (!await link.evaluate(node => node.querySelector('[data-brand-icon="github"]') !== null || node.getAttribute("href")?.startsWith("mailto:"))) return;
      const box = (await link.boundingBox())!;
      const { width, height } = page.viewportSize()!;
      const y = Math.max(0, Math.min(height - 128, Math.round(box.y + box.height / 2) - 64));
      captures.push(await page.screenshot({ clip: { x: 0, y, width, height: 128 }, animations: "disabled" }));
    };
    await link.hover();
    await expect(icon).toHaveCSS("color", active);
    await capture();
    await page.mouse.move(0, 0);
    await page.keyboard.press("Tab");
    await link.focus();
    await expect(link).toBeFocused();
    await expect(icon).toHaveCSS("color", active);
    expect(await link.evaluate(node => node.matches(":focus-visible"))).toBe(true);
    await capture();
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
    await expect(badge).toHaveCSS("overflow", "visible");
    const artwork = badge.locator("svg, img");
    await expect(artwork).toHaveCSS("width", "16px");
    await expect(artwork).toHaveCSS("height", "16px");
    await expect(artwork).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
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

test("academic titles and universities fit on desktop and narrow phones", async ({ page, request }, testInfo) => {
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
      const academicJobs = entries.map(({ en, it, ...entry }) => ({ ...entry, role: locale === "en" ? en : it }));
      expect((await publish([...academicJobs, ...concurrentJobs])).status()).toBe(200);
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

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: Experience fits desktop and scrolls the page on short screens`, async ({ playwright }, testInfo) => {
    const browser = await playwright.chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"],
      ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}),
    });
    try {
      const context = await browser.newContext({ baseURL: process.env.PLAYWRIGHT_BASE_URL });
      await installOfflineReview(context);
      const page = await context.newPage();
      await fixVisualDate(page);
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      await page.addInitScript(value => localStorage.setItem("theme", value), theme);
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.goto("/en/about");
      await stablePage(page);
      const timeline = journey(page);
      const details = page.locator("#journey-detail");
      const footer = page.getByRole("contentinfo");
      const pageOverflow = () => page.evaluate(() => document.documentElement.scrollHeight - document.documentElement.clientHeight);
      await expect(footer).toBeInViewport({ ratio: 1 });
      expect(await pageOverflow()).toBe(0);
      for (const [name, pane] of [["timeline", timeline], ["story", details]] as const) {
        await expect(pane).toHaveCSS("overflow-y", "auto");
        await expect.poll(() => pane.evaluate(node => node.scrollHeight > node.clientHeight)).toBe(true);
        await pane.hover();
        await page.mouse.wheel(0, 160);
        await expect.poll(() => pane.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
        const box = (await pane.boundingBox())!;
        const thumbY = await pane.evaluate(node => {
          const track = node.clientHeight;
          return Math.max(16, node.scrollTop / node.scrollHeight * track + track * track / node.scrollHeight / 2);
        });
        await page.mouse.move(box.x + box.width - 5, box.y + Math.min(box.height - 8, thumbY));
        await page.screenshot({ path: testInfo.outputPath(`scrollbar-${name}-hover-desktop-${theme}.png`), animations: "disabled" });
        await expect(footer).toBeInViewport({ ratio: 1 });
      }
      for (const viewport of [{ width: 1280, height: 639 }, { width: 390, height: 844 }]) {
        await page.setViewportSize(viewport);
        await expect(timeline).not.toHaveCSS("overflow-y", "auto");
        await expect(details).toHaveCSS("overflow-y", "visible");
        expect(await pageOverflow()).toBeGreaterThan(0);
        await footer.scrollIntoViewIfNeeded();
        await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
        await expect(footer.getByRole("link", { name: "Email" })).toBeInViewport({ ratio: 1 });
        await page.screenshot({ path: testInfo.outputPath(`page-scrolled-${viewport.width === 1280 ? "short-desktop" : "mobile"}-${theme}.png`), animations: "disabled" });
      }
    } finally { await browser.close(); }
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
      const links: Buffer[] = [];
      await expectDrawnIcons(workGitHub);
      await expectIconLinkColors(page, page.getByRole("region", { name: "Resources", exact: true }).locator("a svg"), theme, links);
      await expect(workGitHub).toHaveCSS("width", "16px");
      await expect(workGitHub).toHaveCSS("height", "16px");
      const githubPaths = await workGitHub.locator("path").evaluateAll(nodes => nodes.map(node => node.getAttribute("d")));
      expect(githubPaths.length).toBeGreaterThan(0);
      expect(await page.locator('footer [data-brand-icon="github"] path').evaluateAll(nodes => nodes.map(node => node.getAttribute("d")))).toEqual(githubPaths);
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
      await compareScreenshot(page, `work-${mode.name}-${theme}.png`, testInfo, {
        fullPage: true, animations: "disabled",
      }, 100);
      await page.goto("/en/about");
      await expect(page.getByRole("heading", { level: 2, name: "Software engineer" })).toBeVisible();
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
      for (const brand of ["github", "linkedin", "x"]) {
        const icon = footer.locator(`[data-brand-icon="${brand}"]`);
        await expectDrawnIcons(icon);
        await expect(icon).toHaveCSS("width", "16px");
        await expect(icon).toHaveCSS("height", "16px");
        const link = icon.locator("..");
        await expect(link).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      }
      await expectIconLinkColors(page, footer.locator("svg"), theme, links);
      expect(links).toHaveLength(6);
      await saveInteractionStates(page, testInfo.outputPath(`work-footer-links-hover-keyboard-focus-${mode.name}-${theme}.png`), links);
      await writeFile(process.env.VISUAL_NOTION_FIXTURE_STATE!, "publication");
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
      await page.goto("/en/about");
      const navigation: Buffer[] = [];
      for (const locale of ["en", "it"] as const) {
        const menu = page.getByRole("button", { name: locale === "en" ? "Open navigation" : "Apri navigazione", exact: true });
        for (let step = 0; step < 12 && !(await menu.evaluate(node => node === document.activeElement)); step++) await page.keyboard.press("Tab");
        await expect(menu).toBeFocused();
        await page.keyboard.press("Enter");
        const preferences = page.getByRole("navigation", { name: locale === "en" ? "Navigation and preferences" : "Navigazione e preferenze", exact: true });
        await expect(preferences).toBeVisible();
        const nav = mode.name === "mobile" ? preferences : page.getByRole("navigation", { name: locale === "en" ? "Main navigation" : "Navigazione principale", exact: true });
        await expect(nav.getByRole("link", { name: locale === "en" ? "Journey" : "Percorso", exact: true })).toHaveAttribute("href", `/${locale}/about`);
        const english = preferences.getByRole("menuitemradio", { name: "English", exact: false });
        for (let step = 0; step < 8 && !(await english.evaluate(node => node === document.activeElement)); step++) await page.keyboard.press("Tab");
        await expect(english).toBeFocused();
        const nextLocale = locale === "en" ? "it" : "en";
        if (nextLocale === "it") await page.keyboard.press("ArrowDown");
        const choice = preferences.getByRole("menuitemradio", { name: nextLocale === "it" ? "Italiano" : "English", exact: false });
        await expect(choice).toBeFocused();
        expect(await choice.evaluate(node => node.matches(":focus-visible"))).toBe(true);
        navigation.push(await page.screenshot({ animations: "disabled" }));
        await page.keyboard.press("Enter");
        await expect(page).toHaveURL(new RegExp(`/${nextLocale}/about$`));
        await stablePage(page);
      }
      await saveInteractionStates(page, testInfo.outputPath(`navigation-keyboard-en-it-${mode.name}-${theme}.png`), navigation);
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
      await capture("-selection");
      const research = career.locator("li[data-entry] button", { hasText: "research/test-lab" });
      await research.click();
      await expect(page.locator("#career-story h2")).toHaveText("Researcher");
      await expect(page).toHaveURL(/\?experience=test-lab$/);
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
