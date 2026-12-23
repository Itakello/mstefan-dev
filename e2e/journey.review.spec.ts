import { expectAccessible } from "./accessibility";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installOfflineReview } from "./offline-review";

test.use({ video: "off" });

async function publishResearchCareer(request: APIRequestContext, locale: string) {
  const password = process.env.VISUAL_CAREER_PASSWORD;
  if (!password) throw new Error("An isolated career fixture password is required");
  const credentials = { email: "visual-career@example.invalid", password };
  if (!(await request.post("/api/users/login", { data: credentials })).ok()) {
    expect((await request.post("/api/users/first-register", { data: credentials })).status()).toBe(200);
  }
  const path = `/api/globals/career?locale=${locale}`;
  const original = await request.get(`${path}&draft=false`);
  expect(original.status()).toBe(200);
  const { jobs, assets } = await original.json();
  const publish = async (data: { jobs: unknown; assets: unknown }) => {
    expect((await request.post(`${path}&publishSpecificLocale=${locale}`, { data: { ...data, _status: "published" } })).status()).toBe(200);
  };
  const researchJobs = [
    { branchName: "education/trento-master", role: "Master’s in AI", company: "Università di Trento", startDate: "2022-09-01", endDate: "2025-03-01", summary: "Degree fixture", color: "#1267ab" },
    { branchName: "research/amsterdam", parentBranchName: "education/trento-master", role: "Thesis research", company: "University of Amsterdam", startDate: "2024-09-01", endDate: "2024-12-01", summary: "Research fixture", color: "#f4a55d" },
    { branchName: "research/mobs-fbk", parentBranchName: "education/trento-master", role: "Research internship", company: "Fondazione Bruno Kessler", startDate: "2024-05-01", endDate: "2024-07-01", summary: "Internship fixture", color: "#c77835" },
  ];
  const photo = await request.post(`/api/media?locale=${locale}`, { multipart: {
    file: { name: `research-portrait-${locale}.jpg`, mimeType: "image/jpeg", buffer: await readFile("public/profile-photo.jpg") },
    _payload: JSON.stringify({ alt: "Research experience portrait" }),
  } });
  expect(photo.status()).toBe(201);
  const document = await request.post("/api/documents", { multipart: {
    file: { name: `research-attachment-${locale}.pdf`, mimeType: "application/pdf", buffer: await readFile("tests/fixtures/research.pdf") },
    _payload: "{}",
  } });
  expect(document.status()).toBe(201);
  const researchAssets = [{ branchName: "research/amsterdam", photo: (await photo.json()).doc.id,
    documents: [{ title: "Research experience attachment", file: (await document.json()).doc.id }] }];
  await publish({ jobs: researchJobs, assets: researchAssets });
  return () => publish({ jobs, assets });
}

async function expandJourney(page: Page, locale: string) {
  const button = page.getByRole("button", { name: locale === "it" ? "Espandi percorso" : "Expand journey", exact: true });
  if (await button.isVisible()) await button.click();
}

for (const locale of ["en", "it"] as const) {
  for (const width of [1280, 390]) {
    test(`${locale} ${width}px: research shares one detail across filters and degree links keep project and experience identities`, async ({ page, context, request }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await installOfflineReview(context);
      await writeFile(process.env.VISUAL_NOTION_FIXTURE_STATE!, "journey");
      const theme = width === 390 ? "dark" : "light";
      await page.addInitScript(value => localStorage.setItem("theme", value), theme);
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      if (locale === "it" && width === 1280) {
        await page.goto("/it");
        await expect(page.locator("h1")).toBeVisible();
        await expectAccessible(page, testInfo, "home-it-desktop");
        await page.getByRole("button", { name: "Parliamone", exact: true }).click();
        await expect(page.getByLabel("La tua email")).toBeVisible();
        await expectAccessible(page, testInfo, "contact-it-desktop");
        await page.goto("/it/about");
        await expect(page.locator("#career-story")).toBeVisible();
        await expectAccessible(page, testInfo, "about-it-desktop");
      }
      const restoreCareer = await publishResearchCareer(request, locale);
      try {
        const nav = page.getByRole("navigation", { name: locale === "it" ? "Esperienze e progetti" : "Experience and projects", exact: true });
        await page.goto(`/${locale}/about`);
        const openSearch = page.getByRole("button", { name: locale === "it" ? "Apri ricerca" : "Open search" });
        const search = page.getByRole("searchbox", { name: locale === "it" ? "Cerca nel percorso" : "Search journey" });
        await expect(search).toBeHidden();
        await openSearch.click();
        await expect(search).toBeFocused();
        const graph = nav.locator('[data-career-graph="desktop"]');
        const fullHeight = Number(await graph.getAttribute("height"));
        await search.fill("Python");
        await expect(nav.getByRole("button", { name: /LLM Interaction Simulator/ })).toBeVisible();
        await search.fill("universita di trento");
        await expect(nav.getByRole("button", { name: /Master’s in AI/ })).toBeVisible();
        await search.fill("Internship fixture");
        await expect(nav.locator("li[data-entry]")).toHaveCount(1);
        await expect(nav.locator('[data-career-branch][data-career-selectable="false"]')).toHaveCount(1);
        await expect.poll(async () => Number(await graph.getAttribute("height"))).toBeLessThan(fullHeight);
        await nav.getByRole("button", { name: /LLM Interaction Simulator/ }).click();
        await expect(page.getByRole("heading", { name: "LLM Interaction Simulator", exact: true })).toBeVisible();
        if (width === 390) await expect(nav.getByRole("status")).toBeHidden();
        await search.click();
        await search.fill("no matching entry a1b2c3");
        await expect(nav.getByRole("status")).toHaveText(locale === "it" ? "Nessun risultato" : "No results");
        await page.getByRole("button", { name: locale === "it" ? "Chiudi ricerca" : "Close search" }).click();
        await expect(search).toBeHidden();
        await expect(openSearch).toBeFocused();
        await expect(nav.locator("li[data-entry] button", { hasText: "Master’s in AI" })).toBeVisible();
        await openSearch.press("Enter");
        await expect(search).toBeFocused();
        await search.press("Escape");
        await expect(openSearch).toBeFocused();
        for (const [slug, legacy, title, company, role] of [
          ["physiq", "amsterdam", "PhysIQ", "University of Amsterdam", "Thesis research"],
          ["llm-interaction-simulator", "mobs-fbk", "LLM Interaction Simulator", "Fondazione Bruno Kessler", "Research internship"],
        ]) {
          await page.goto(`/${locale}/about?experience=${legacy}`);
          await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
          await expect(page.locator("[data-work-content]")).toContainText(company);
          await expandJourney(page, locale);
          const row = nav.locator("li[data-entry] button", { has: page.locator("strong", { hasText: new RegExp(`^${role}$`) }) });
          await expect(row).toHaveCount(1);
          await expect(row).toContainText(title);
          await expect(row).toHaveAttribute("aria-pressed", "true");
          if (locale === "it" && slug === "physiq") await expectAccessible(page, testInfo, width === 1280 ? "project-it-desktop" : "journey-it-mobile");
          await expect(row).toContainText(`research/${legacy}`);
          await expect(nav.locator("li[data-entry] button", { hasText: `research/${legacy}` })).toHaveCount(1);
          for (const filter of ["experience", "work"]) {
            await page.goto(`/${locale}/about?show=${filter}&project=${slug}`);
            await expandJourney(page, locale);
            await expect(row).toBeVisible();
            await expect(row).toHaveAttribute("aria-pressed", "true");
            await row.click();
            await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
            if (filter === "work") {
              const branch = nav.locator('[data-career-branch][data-highlighted="true"]');
              const branchKey = await branch.getAttribute("data-career-branch");
              await page.goto(`/${locale}/about?show=work&project=pruning-tom`);
              await expect(page.getByRole("heading", { name: "Pruning & ToM", exact: true })).toBeVisible();
              await expandJourney(page, locale);
              const main = nav.locator("[data-career-main-branch]");
              await expect(main).toHaveAttribute("data-career-selectable", "false");
              const today = main.locator("[data-career-today-mark]");
              await today.scrollIntoViewIfNeeded();
              await expect(today).toHaveCSS("pointer-events", "none");
              const bounds = (await today.boundingBox())!;
              await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
              await expect(page).toHaveURL(new RegExp(`/about\\?show=work&project=pruning-tom$`));
              const researchBranch = nav.locator(`[data-career-branch="${branchKey}"]`);
              await expect(researchBranch).toHaveAttribute("data-career-selectable", "true");
              await researchBranch.locator("[data-career-head]").click({ timeout: 5000 });
              await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
            }
          }
          await expandJourney(page, locale);
          const filters = page.getByRole("group", { name: locale === "it" ? "Filtra percorso" : "Filter journey" });
          await filters.getByRole("button", { name: locale === "it" ? "Progetti" : "Projects", exact: true }).click();
          await filters.getByRole("button", { name: locale === "it" ? "Esperienze" : "Experience", exact: true }).click();
          expect(new URL(page.url()).searchParams.get("show")).toBe("experience");
          expect(new URL(page.url()).searchParams.get("project")).toBe(slug);
          await expect(row).toHaveAttribute("aria-pressed", "true");
          await row.click();
          await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
          const origin = page.locator('[data-journey-kind="experience"]', { hasText: "Master’s in AI" });
          await expect(origin.locator("svg.lucide-git-branch")).toHaveCount(1);
          await expect(origin).toHaveAttribute("href", `/${locale}/about?experience=trento-master`);
          await origin.click();
          await expect(page.locator("#career-story h2")).toHaveText("Master’s in AI");
          const relations = page.getByRole("region", { name: locale === "it" ? "Progetti ed esperienze" : "Projects and experiences" });
          const research = relations.getByRole("link", { name: new RegExp(`^${title}`) });
          await expect(research).toHaveAttribute("data-journey-kind", "experience");
          await expect(research.locator("svg.lucide-git-branch")).toHaveCount(1);
          const pruning = relations.getByRole("link", { name: /^Pruning & ToM/ });
          await expect(pruning).toHaveAttribute("data-journey-kind", "project");
          await expect(pruning.locator("svg.lucide-git-commit-horizontal")).toHaveCount(1);
          expect(await research.evaluate(link => getComputedStyle(link).borderInlineStartColor)).not.toEqual(await pruning.evaluate(link => getComputedStyle(link).borderInlineStartColor));
          await expect(relations.getByRole("link", { name: /^Lecture Summarizer/ })).toHaveCount(1);
          await research.click();
          await expect(page).toHaveURL(new RegExp(`/about\\?project=${slug}$`));
          await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
        }
        await page.goto(`/${locale}/projects?project=PhysIQ`);
        await expect(page).toHaveURL(new RegExp(`/about\\?project=physiq$`));
        await expect(page.getByRole("heading", { name: "PhysIQ", exact: true })).toBeVisible();
        if (locale === "en" && width === 1280) await page.goto(`/${locale}/about?show=work&project=physiq`);
        const portrait = page.getByRole("img", { name: "Research experience portrait" });
        await expect(portrait).toBeVisible();
        await expect.poll(() => portrait.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
        const attachment = page.getByText("Research experience attachment", { exact: true });
        await attachment.scrollIntoViewIfNeeded();
        await expect(attachment).toBeVisible();
        await expect(page.locator("[data-document-text]")).toContainText("Research");
        const backlink = page.locator('[data-journey-kind="experience"]');
        const expectInheritedLinkColor = () => expect.poll(() => backlink.evaluate(link =>
          Array.from(link.querySelectorAll("svg, span")).every(child => getComputedStyle(child).color === getComputedStyle(link).color))).toBe(true);
        await expectInheritedLinkColor();
        if (locale === "en" && width === 1280) {
          const directory = await mkdtemp(join(tmpdir(), "research-review-"));
          try {
            await backlink.hover();
            await expect(backlink).toHaveCSS("color", "rgb(0, 0, 0)");
            await expectInheritedLinkColor();
            const light = join(directory, "light-hover.png");
            const forced = join(directory, "forced-colors-focus.png");
            await page.screenshot({ path: light, animations: "disabled" });
            await page.emulateMedia({ forcedColors: "active" });
            await page.mouse.move(0, 0);
            await page.keyboard.press("Tab");
            await backlink.focus();
            await expect(backlink).toHaveCSS("outline-width", "2px");
            await expectInheritedLinkColor();
            await page.screenshot({ path: forced, animations: "disabled" });
            // Preserve both native-resolution states within the existing evidence count limit.
            execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-i", light, "-i", forced, "-filter_complex", "hstack", "-frames:v", "1", "-threads", "1", testInfo.outputPath("unified-research-en-desktop-light-hover-forced-colors-focus.png")]);
          } finally {
            await page.emulateMedia({ forcedColors: "none" });
            await rm(directory, { recursive: true, force: true });
          }
        }
        if (locale === "it" && width === 390) {
          await page.keyboard.press("Tab");
          await backlink.focus();
          await expect(backlink).toHaveCSS("outline-width", "2px");
          await expect(backlink).toHaveCSS("color", "rgb(255, 255, 255)");
          await expectInheritedLinkColor();
          await page.screenshot({ path: testInfo.outputPath("unified-research-it-mobile-dark-focus-with-experience-media.png"), fullPage: true, animations: "disabled" });
        }
        await page.goto(`/${locale}/about?show=work&project=pruning-tom`);
        await page.locator('[data-journey-kind="experience"]').click();
        await expect(page).toHaveURL(new RegExp(`/about\\?experience=trento-master$`));
        await expect(page.locator("#career-story h2")).toHaveText("Master’s in AI");
      } finally {
        await restoreCareer();
        await writeFile(process.env.VISUAL_NOTION_FIXTURE_STATE!, "multiple");
      }
    });

}
}
