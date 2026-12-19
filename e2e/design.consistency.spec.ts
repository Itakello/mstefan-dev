import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { installOfflineReview } from "./offline-review";
import { expectDrawnIcons, fixVisualDate, stablePage } from "./visual-ready";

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
  await target.screenshot({ ...options, mask: [], path: testInfo.outputPath(name) });
  await expect.soft(target).toHaveScreenshot(name, { ...options, maxDiffPixels });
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
  const credentials = { email: "visual-career@example.invalid", password: careerFixturePassword };
  expect((await request.post(careerFixtureRegistered ? "/api/users/login" : "/api/users/first-register", { data: credentials })).status()).toBe(200);
  careerFixtureRegistered = true;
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
        const mainRow = page.locator("[data-career-main-row]");
        const mainBounds = (await mainRow.boundingBox())!;
        expect((await mainRow.locator(".career-tag").boundingBox())!.y).toBeGreaterThanOrEqual(mainBounds.y);
        for (const entry of entries) {
          const row = page.locator(`button[data-career-job="${entry.branchName}"]`);
          await row.click();
          const title = row.getByText(entry[locale], { exact: true });
          const subtitle = row.getByText(entry.company, { exact: true });
          const heading = page.locator("#career-story article header");
          const organization = heading.getByText(entry.company, { exact: true });
          await expect(heading.getByRole("heading", { level: 2 })).toHaveText(entry[locale]);
          await expect(row.locator(".career-tag")).toHaveText(entry.branchName);
          await expect(row.locator("svg")).toHaveCount(0);
          await expect(organization.locator("svg.lucide-building2")).toHaveAttribute("aria-hidden", "true");
          const calendar = heading.locator("svg.lucide-calendar-days");
          await expect(calendar).toHaveAttribute("aria-hidden", "true");
          const dates = calendar.locator("..");
          const timelineDates = row.getByText(await dates.innerText(), { exact: true });
          await expect(timelineDates).toBeVisible();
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
        await page.screenshot({ path: testInfo.outputPath(`academic-timeline-${locale}-${width}.png`), fullPage: true, animations: "disabled" });
      }
    } finally {
      expect((await publish(jobs)).status()).toBe(200);
    }
  }
});

test("career graph captures stay identical across wall dates while timers run", async ({ page, request }, testInfo) => {
  const credentials = { email: "visual-career@example.invalid", password: careerFixturePassword };
  expect((await request.post(careerFixtureRegistered ? "/api/users/login" : "/api/users/first-register", { data: credentials })).status()).toBe(200);
  careerFixtureRegistered = true;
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
      const graph = page.getByRole("region", { name: "Career", exact: true });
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

test("Experience fits the desktop viewport and uses page scroll on narrow or short screens", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/en/about");
  await stablePage(page);
  const timeline = page.getByRole("region", { name: "Career", exact: true });
  const details = page.getByRole("group", { name: "Experience details" });
  const footer = page.getByRole("contentinfo");
  const pageOverflow = () => page.evaluate(() => document.documentElement.scrollHeight - document.documentElement.clientHeight);
  await expect(footer).toBeInViewport({ ratio: 1 });
  expect(await pageOverflow()).toBe(0);
  await expect(timeline).toHaveCSS("overflow-y", "auto");
  await details.hover();
  await page.mouse.wheel(0, 160);
  await expect.poll(() => details.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  await expect(footer).toBeInViewport({ ratio: 1 });
  for (const viewport of [{ width: 1280, height: 719 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    await expect(timeline).toHaveCSS("overflow-y", "visible");
    await expect(details).toHaveCSS("overflow-y", "visible");
    expect(await pageOverflow()).toBeGreaterThan(0);
    await footer.scrollIntoViewIfNeeded();
    await expect(footer.getByRole("link", { name: "Email" })).toBeInViewport({ ratio: 1 });
  }
});

for (const mode of modes) {
  for (const theme of ["light", "dark"] as const) {
    test(`${mode.name} ${theme}: Home, Work, About and footer remain consistent`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: mode.width, height: mode.height });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      await page.addInitScript(value => localStorage.setItem("theme", value), theme);
      await page.goto("/en/projects?project=LLM%20Interaction%20Simulator");
      await expect(page.getByRole("heading", { name: "My work", exact: true })).toBeVisible();
      if (theme === "dark") await expect(page.locator("html")).toHaveClass(/\bdark\b/);
      else await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
      const workGitHub = page.getByRole("link", { name: "Source code", exact: true }).locator('[data-brand-icon="github"]');
      await expectDrawnIcons(workGitHub);
      await expectIconLinkColors(page, workGitHub.locator("xpath=ancestor::div[1]").locator("a svg"), theme);
      const githubShape = await workGitHub.innerHTML();
      await expect(page.locator('footer [data-brand-icon="github"]')).toHaveJSProperty("innerHTML", githubShape);
      if (mode.name === "mobile") {
        const picker = page.getByRole("combobox", { name: "Choose a project" });
        await expect(picker.locator("optgroup")).toHaveCount(3);
        await expect(picker.locator('optgroup[label="2026"] option')).toHaveText(["The Karakal Times"]);
        await expect(picker.locator('optgroup[label="2025"] option')).toHaveText(["mstefan.dev"]);
        await expect(picker.locator('optgroup[label="2024"] option')).toHaveText(["LLM Interaction Simulator"]);
        await picker.selectOption({ label: "mstefan.dev" });
      } else {
        const picker = page.getByRole("navigation", { name: "Choose a project" });
        await expect(picker.getByRole("heading")).toHaveText(["2026", "2025", "2024"]);
        await picker.getByRole("button", { name: "Select mstefan.dev", exact: true }).click();
      }
      await expect(page).toHaveURL(/\?project=mstefan-dev$/);
      await page.goBack();
      await expect(page.locator("#selected-work-title")).toHaveText("LLM Interaction Simulator");
      await page.goForward();
      await expect(page.locator("#selected-work-title")).toHaveText("mstefan.dev");
      await page.reload();
      await expect(page.locator("#selected-work-title")).toHaveText("mstefan.dev");
      await expectTransparentBadges(page);
      await stablePage(page);
      const footer = page.getByRole("contentinfo");
      const footerHeight = () => footer.evaluate(node => node.getBoundingClientRect().height);
      const sharedFooterHeight = await footerHeight();
      await compareScreenshot(page, `work-${mode.name}-${theme}.png`, testInfo, {
        fullPage: true, animations: "disabled",
        mask: [page.getByRole("img", { name: "Desktop: Screenshot of mstefan.dev", exact: true }), page.locator("footer p")],
      }, 100);
      await page.goto("/en/about");
      await expect(page.getByRole("heading", { level: 2, name: "Software engineer" })).toBeVisible();
      await stablePage(page);
      if (mode.name === "desktop") await expect(page.locator('#career svg[role="group"]')).toBeVisible();
      else await expect(page.locator('#career [data-career-graph="phone"]')).toBeVisible();
      await compareScreenshot(page, `about-${mode.name}-${theme}.png`, testInfo, {
        fullPage: true, animations: "disabled", mask: [page.locator("footer p")],
      }, 100);
      expect(await footerHeight()).toBe(sharedFooterHeight);
      await footer.scrollIntoViewIfNeeded();
      await compareScreenshot(footer, `footer-${mode.name}-${theme}.png`, testInfo, {
        animations: "disabled", mask: [footer.locator("p")],
      }, 20);
      for (const brand of ["github", "linkedin", "x"]) {
        const icon = footer.locator(`[data-brand-icon="${brand}"]`);
        await expectDrawnIcons(icon);
        const link = icon.locator("..");
        await expect(link).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      }
      await expectIconLinkColors(page, footer.locator("svg"), theme);
      await writeFile(process.env.VISUAL_NOTION_FIXTURE_STATE!, "publication");
      await page.goto("/en");
      const featured = page.locator("main [data-featured-work]");
      await expect(featured).toHaveCount(2);
      await expect(featured.last()).toHaveAttribute("href", "/en/projects?project=lecture-summarizer");
      await expect(featured.first()).toHaveAttribute("href", "/en/projects?project=llm-interaction-simulator");
      await stablePage(page);
      expect(await footerHeight()).toBe(sharedFooterHeight);
      await compareScreenshot(page, `home-${mode.name}-${theme}.png`, testInfo, {
        fullPage: true, animations: "disabled", mask: [page.locator("footer p")],
      }, 100);
      const contact = page.getByRole("button", { name: "Get in touch" });
      await contact.click();
      const email = page.getByLabel("Your email");
      const message = page.getByLabel("Message", { exact: true });
      await expect(email).toBeVisible();
      await expect(message).toBeVisible();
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

const careerFixturePassword = randomBytes(24).toString("base64url");
const completedCareerJobs = [
  { branchName: "work/amazon", company: "Amazon", role: "Software Development Engineer I", startDate: "2022-01-01", endDate: "2024-01-01", ongoing: false, summary: "Completed work experience for visual review.", color: "#c77835" },
  { branchName: "research/test-lab", company: "Test Lab", role: "Researcher", startDate: "2023-04-01", endDate: "2023-12-01", ongoing: false, summary: "Nearby branch endpoint for visual review.", color: "#1267ab" },
  { branchName: "education/test-university", company: "Test University", role: "Qualification", startDate: "2014-01-01", endDate: "2023-01-01", ongoing: false, summary: "Completed education experience for visual review.", color: "#1267ab" },
];
let careerFixtureRegistered = false;

for (const theme of ["light", "dark"] as const) {
  test(`desktop ${theme}: completed Career endpoints, keyboard focus and selection`, async ({ page, request }, testInfo) => {
    const credentials = { email: "visual-career@example.invalid", password: careerFixturePassword };
    const authenticated = await request.post(careerFixtureRegistered ? "/api/users/login" : "/api/users/first-register", { data: credentials });
    expect(authenticated.status()).toBe(200);
    careerFixtureRegistered = true;
    const original = await request.get("/api/globals/career?locale=en&draft=false");
    expect(original.status()).toBe(200);
    const { jobs } = await original.json();
    const publish = (value: typeof completedCareerJobs) => request.post("/api/globals/career?locale=en&publishSpecificLocale=en", { data: { jobs: value, _status: "published" } });
    try {
      expect((await publish(completedCareerJobs)).status()).toBe(200);
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      await page.addInitScript(value => localStorage.setItem("theme", value), theme);
      await page.goto("/en/about");
      await stablePage(page);
      const career = page.getByRole("region", { name: "Career", exact: true });
      const row = career.locator('button[data-career-job="work/amazon"]');
      const branch = career.locator('[data-career-branch][aria-label^="work/amazon:"]');
      await expect(row.getByText("Jan 2022 – Jan 2024", { exact: true })).toBeVisible();
      await expect(career.getByRole("list", { name: "Calendar years", exact: true }).locator("time"))
        .toHaveText(["Today", "2026", "2025", "2024", "2023", "2022", "2021", "2020", "2019", "2018", "2017", "2016", "2015", "2014"]);
      await expect(career.getByText("Dates not provided", { exact: true })).toHaveCount(0);
      await expect(branch.locator("[data-career-head]")).toHaveCSS("fill", "rgb(213, 104, 252)");
      await expect(row).toHaveCSS("border-bottom-width", "0px");
      await expect(branch.locator("path")).toHaveCount(2);
      await expect(career.locator('[data-career-branch][aria-label^="research/test-lab:"]').locator("path")).toHaveCount(2);
      const capture = (state: string) => career.screenshot({ path: testInfo.outputPath(`career-completed${state}-desktop-${theme}.png`), animations: "disabled" });
      const scroll = await career.evaluate(element => ({ height: element.scrollHeight, client: element.clientHeight }));
      expect(scroll.height).toBeGreaterThan(scroll.client);
      const storyTop = (await page.locator("#career-story").boundingBox())!.y;
      await career.evaluate(element => { element.scrollTop = element.scrollHeight; });
      expect((await page.locator("#career-story").boundingBox())!.y).toBeCloseTo(storyTop, 0);
      await career.evaluate(element => { element.scrollTop = 0; });
      await capture("");
      await page.keyboard.press("Tab");
      await branch.focus();
      await expect(branch).toBeFocused();
      expect(await branch.evaluate(node => node.matches(":focus-visible"))).toBe(true);
      await expect(row).toHaveAttribute("aria-pressed", "false");
      await capture("-focus");
      await branch.press("Enter");
      await expect(row).toHaveAttribute("aria-pressed", "true");
      await expect(row).toBeFocused();
      await expect(row).toHaveCSS("box-shadow", "none");
      await expect(row).toHaveCSS("outline-style", "solid");
      await expect(page.locator("#career-story h2")).toHaveText("Software Development Engineer I");
      await expect(page.locator("#career-story article header").getByText("Amazon", { exact: true })).toBeVisible();
      await expect(page).toHaveURL(/\?experience=amazon$/);
      await capture("-selection");
      await row.click();
      await expect(row).toHaveCSS("outline-style", "none");
      await expect(row).toHaveCSS("box-shadow", "none");
      await branch.locator("[data-career-head]").click();
      await expect(branch).toHaveCSS("outline-style", "none");
      await capture("-pointer-selection");
      await page.keyboard.press("Tab");
      await branch.focus();
      await branch.locator("[data-career-head]").click();
      await expect(row).toHaveAttribute("aria-pressed", "true");
      await expect(branch).toHaveCSS("box-shadow", "none");
      await expect(row).toHaveCSS("outline-style", "none");

      const research = career.locator('button[data-career-job="research/test-lab"]');
      const researchBranch = career.locator('[data-career-branch][aria-label^="research/test-lab:"]');
      await research.click();
      await expect(researchBranch).toHaveAttribute("aria-pressed", "true");
      await expect(page.locator("#career-story h2")).toHaveText("Researcher");
      await expect(page).toHaveURL(/\?experience=test-lab$/);
      await page.goBack();
      await expect(row).toHaveAttribute("aria-pressed", "true");
      await page.goForward();
      await page.reload();
      await expect(research).toHaveAttribute("aria-pressed", "true");
      await career.locator("[data-career-main-row]").click();
      await expect(page).toHaveURL(/\/en\/about$/);
      await researchBranch.press("Enter");
      await expect(research).toHaveAttribute("aria-pressed", "true");
      await expect(page.locator("#career-story h2")).toHaveText("Researcher");

      await page.setViewportSize({ width: 1280, height: 600 });
      const education = career.locator("button[data-career-job]", { hasText: "education/test-university" });
      const storyHeading = page.locator("#career-story h2");
      await education.scrollIntoViewIfNeeded();
      await expect(storyHeading).not.toBeInViewport();
      await education.click();
      await expect(storyHeading).toHaveText("Qualification");
      await expect(storyHeading).toBeInViewport();

      expect((await publish([])).status()).toBe(200);
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.reload();
      await expect(career).toHaveCount(0);
      await expect(page.getByRole("contentinfo")).toBeInViewport({ ratio: 1 });
      expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(720);
    } finally {
      expect((await publish(jobs)).status()).toBe(200);
    }
  });
}
