import { seedPortfolio } from "./portfolio-fixture";
import { expectAccessible } from "./accessibility";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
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
    // The browser journey can outlive the fixture server's keep-alive window.
    const response = await request.post(`${path}&publishSpecificLocale=${locale}`, {
      headers: { Connection: "close" },
      data: { ...data, _status: "published" },
    });
    expect(response.status()).toBe(200);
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
  return {
    restoreCareer: () => publish({ jobs, assets }),
    addUndatedExperience: () => publish({
      jobs: [...researchJobs, { branchName: "work/mentoring", role: "Mentoring", company: "Community", summary: "Mentoring fixture", color: "#1267ab" }],
      assets: researchAssets,
    }),
  };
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
      await seedPortfolio("journey");
      const theme = locale === "it" ? "dark" : "light";
      const viewport = width === 390 ? "mobile" : "desktop";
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
      const { restoreCareer, addUndatedExperience } = await publishResearchCareer(request, locale);
      try {
        const nav = page.getByRole("navigation", { name: locale === "it" ? "Esperienze e progetti" : "Experience and projects", exact: true });
        await page.goto(`/${locale}/about`);
        const openSearch = page.getByRole("button", { name: locale === "it" ? "Apri ricerca" : "Open search" });
        const search = page.getByRole("searchbox", { name: locale === "it" ? "Cerca nel percorso" : "Search journey" });
        const filterToggle = page.getByRole("button", { name: locale === "it" ? /^Filtra percorso/ : /^Filter journey/ });
        const filters = page.getByRole("group", { name: locale === "it" ? "Filtra percorso" : "Filter journey", includeHidden: true });
        const profileTitle = locale === "it" ? "Sviluppatore software" : "Software Engineer";
        const profileRow = nav.getByRole("button", { name: "master " + profileTitle, exact: true });
        const chooseFilter = async (category: string) => {
          await filterToggle.click();
          const all = filters.getByRole("button", { name: locale === "it" ? "Tutto" : "All", exact: true });
          await all.click();
          if (category !== (locale === "it" ? "Tutto" : "All")) {
            await filters.getByRole("button", { name: category, exact: true }).click();
          }
          await expect(filters).toBeVisible();
          await page.keyboard.press("Escape");
          await expect(filters).toBeHidden();
          await expect(filterToggle).toBeFocused();
        };
        const captureSearch = (state: string, mode = theme) => page.screenshot({
          path: testInfo.outputPath(`journey-search-${state}-${viewport}-${mode}.png`), animations: "disabled",
        });
        const captureResults = async (state: string) => {
          await expandJourney(page, locale);
          await expect(filters).toBeHidden();
          await expect(nav.locator('li[data-entry] button[aria-pressed="true"]')).toBeInViewport({ ratio: 1 });
          await page.screenshot({ path: testInfo.outputPath(`journey-filter-${state}-${viewport}-${theme}.png`), animations: "disabled" });
        };
        await expect(search).toBeHidden();
        if (width === 390) await page.setViewportSize({ width: 320, height: 900 });
        await expect(filterToggle).toBeVisible();
        await expect(filterToggle).toHaveText("");
        await expect(filterToggle).toHaveAccessibleName(locale === "it" ? "Filtra percorso" : "Filter journey");
        await expect(filters).toBeHidden();
        const storyTop = (await page.locator(".journey-layout").boundingBox())!.y;
        await filterToggle.press("ArrowDown");
        const all = filters.getByRole("button", { name: locale === "it" ? "Tutto" : "All", exact: true });
        await expect(all).toBeFocused();
        expect((await page.locator(".journey-layout").boundingBox())!.y).toBe(storyTop);
        if (locale === "en" ? width === 1280 : width === 390) {
          await page.screenshot({ path: testInfo.outputPath(`journey-filter-open-${locale}-${viewport}-${theme}.png`), animations: "disabled" });
        }
        await expectAccessible(page, testInfo, `journey-filter-${locale}-${viewport}`);
        await all.press("End");
        await expect(filters.locator("button:visible").last()).toBeFocused();
        await page.keyboard.press("Home");
        await expect(all).toBeFocused();
        await all.press("Escape");
        await expect(filters).toBeHidden();
        await expect(filterToggle).toBeFocused();
        await filterToggle.press("Space");
        await all.press("End");
        await page.keyboard.press("Tab");
        await expect(filters).toBeHidden();
        await expect(openSearch).toBeFocused();
        await filterToggle.press("Enter");
        await page.getByRole("heading", { name: locale === "it" ? "Percorso" : "Journey", exact: true }).click();
        await expect(filters).toBeHidden();
        const experienceResearch = locale === "it" ? "Esperienze · Ricerca" : "Experience · Research";
        const projectResearch = locale === "it" ? "Progetti · Ricerca" : "Projects · Research";
        const education = locale === "it" ? "Esperienze · Formazione" : "Experience · Education";
        await filterToggle.click();
        const experienceGroup = filters.getByRole("button", { name: locale === "it" ? "Esperienze" : "Experience", exact: true });
        const projectGroup = filters.getByRole("button", { name: locale === "it" ? "Progetti" : "Projects", exact: true });
        await experienceGroup.press("Enter");
        await expect(filters).toBeVisible();
        await expect(experienceGroup).toHaveAttribute("aria-pressed", "true");
        await expect(experienceGroup).toBeFocused();
        await expect(experienceGroup).toHaveCSS("outline-width", "2px");
        await expect(experienceGroup).toHaveCSS("outline-color", await experienceGroup.evaluate(button => getComputedStyle(button).color));
        await filters.screenshot({ path: testInfo.outputPath(`journey-filter-group-${viewport}-${theme}.png`), animations: "disabled" });
        await expect(profileRow).toBeVisible();
        await expect(filters.getByRole("button", { name: education, exact: true })).toHaveAttribute("aria-pressed", "true");
        await expect(filters.getByRole("button", { name: experienceResearch, exact: true })).toHaveAttribute("aria-pressed", "true");
        await filters.getByRole("button", { name: education, exact: true }).click();
        await expect(experienceGroup).toHaveAttribute("aria-pressed", "mixed");
        await expect(filters.getByRole("button", { name: education, exact: true })).toHaveAttribute("aria-pressed", "false");
        await expect(nav.locator("li[data-entry] button", { hasText: "Master’s in AI" })).toHaveCount(0);
        const researchChoice = filters.getByRole("button", { name: projectResearch, exact: true });
        await researchChoice.press("Enter");
        await expect(researchChoice).toBeFocused();
        await expect(researchChoice).toHaveCSS("outline-width", "2px");
        await expect(experienceGroup).toHaveAttribute("aria-pressed", "mixed");
        await filters.screenshot({ path: testInfo.outputPath(`journey-filter-mixed-${viewport}-${theme}.png`), animations: "disabled" });
        if (locale === "en") {
          await page.emulateMedia({ forcedColors: "active" });
          await expect(projectGroup).toHaveAttribute("aria-pressed", "true");
          await expect(researchChoice).toBeFocused();
          await expect(researchChoice).toHaveCSS("outline-width", "2px");
          await page.screenshot({ path: testInfo.outputPath(`journey-filter-mixed-${viewport}-forced-colors.png`), animations: "disabled" });
          await page.emulateMedia({ forcedColors: "none" });
        }
        await expect(filters).toBeVisible();
        expect(new URL(page.url()).searchParams.getAll("show")).toEqual(["experience:research", "work:research"]);
        const combinedResearch = nav.locator("li[data-entry]");
        await expect(combinedResearch).toHaveCount(6);
        await expect(profileRow).toBeVisible();
        await expect(nav.getByRole("status")).toHaveText(locale === "it" ? "6 risultati" : "6 results");
        expect(await combinedResearch.evaluateAll(rows => new Set(rows.map(row => row.textContent)).size)).toBe(6);
        await page.goBack();
        await expect(projectGroup).toHaveAttribute("aria-pressed", "false");
        await page.goForward();
        await expect(projectGroup).toHaveAttribute("aria-pressed", "true");
        await page.keyboard.press("Escape");
        await nav.locator("li[data-entry] button", { hasText: "Co-Voyager" }).click();
        expect(new URL(page.url()).searchParams.getAll("show")).toEqual(["experience:research", "work:research"]);
        await page.reload();
        await expect(nav.locator("li[data-entry]")).toHaveCount(6);
        await expect(nav.locator("li[data-entry] button", { hasText: "Co-Voyager" })).toHaveAttribute("aria-pressed", "true");
        await captureResults("combined-research");
        await expect(profileRow).toBeVisible();
        await profileRow.click();
        await expect(page.locator("#career-story h2")).toHaveText(profileTitle);
        expect(new URL(page.url()).searchParams.getAll("show")).toEqual(["experience:research", "work:research"]);
        expect(new URL(page.url()).searchParams.get("project")).toBeNull();
        expect(new URL(page.url()).searchParams.get("experience")).toBeNull();
        await expandJourney(page, locale);
        await expect(profileRow).toHaveAttribute("aria-pressed", "true");
        await expect(combinedResearch).toHaveCount(6);
        await expect(nav.getByRole("status")).toHaveText(locale === "it" ? "6 risultati" : "6 results");
        await filterToggle.click();
        await expect(experienceGroup).toHaveAttribute("aria-pressed", "mixed");
        await expect(projectGroup).toHaveAttribute("aria-pressed", "true");
        await filters.getByRole("button", { name: projectResearch, exact: true }).click();
        await experienceGroup.click();
        await expect(experienceGroup).toHaveAttribute("aria-pressed", "true");
        await projectGroup.click();
        await expect(all).toHaveAttribute("aria-pressed", "true");
        expect(new URL(page.url()).searchParams.getAll("show")).toEqual([]);
        await expect(experienceGroup).toHaveAttribute("aria-pressed", "false");
        await expect(projectGroup).toHaveAttribute("aria-pressed", "false");
        await expect(profileRow).toBeVisible();
        await page.keyboard.press("Escape");
        const expectFilter = (group: string | null, type: string | null) => {
          const query = new URL(page.url()).searchParams;
          expect(query.get("show")).toBe(group);
          expect(query.get("type")).toBe(type);
        };
        if (width === 390) {
          const journeyToggle = page.locator("h1 button");
          await journeyToggle.click();
          await expect(journeyToggle).toHaveAttribute("aria-expanded", "false");
          await filterToggle.focus();
          await page.evaluate(() => window.scrollTo(0, 48));
          expect(await page.evaluate(() => window.scrollY)).toBe(48);
          await page.keyboard.press("Enter");
          await filters.getByRole("button", { name: experienceResearch, exact: true }).click();
          await page.keyboard.press("Escape");
          await expect(journeyToggle).toHaveAttribute("aria-expanded", "true");
          expect(await page.evaluate(() => window.scrollY)).toBe(48);
        } else {
          await chooseFilter(experienceResearch);
        }
        expectFilter("experience", "research");
        await expect(profileRow).toBeVisible();
        await expect(nav.getByRole("status")).toHaveText(locale === "it" ? "2 risultati" : "2 results");
        if (width === 1280) {
          await page.setViewportSize({ width, height: 320 });
          const before = await page.evaluate(() => window.scrollY);
          await filterToggle.press("ArrowDown");
          const selected = filters.getByRole("button", { name: experienceResearch, exact: true });
          await expect(selected).toBeFocused();
          await expect(selected).toBeInViewport({ ratio: 1 });
          expect(await page.evaluate(() => window.scrollY)).toBe(before);
          await selected.press("Escape");
          await page.setViewportSize({ width, height: 900 });
        }
        await expect(nav.locator("li[data-entry] button", { hasText: "research/mobs-fbk" })).toBeVisible();
        await expect(nav.locator("li[data-entry] button", { hasText: "Co-Voyager" })).toHaveCount(0);
        await expect(nav.locator("li[data-entry] button", { hasText: "Master’s in AI" })).toHaveCount(0);
        await nav.locator("li[data-entry] button", { hasText: "research/mobs-fbk" }).click();
        expectFilter("experience", "research");
        await expect(page.getByRole("heading", { name: "LLM Interaction Simulator", exact: true })).toBeVisible();
        await page.emulateMedia({ reducedMotion: "no-preference" });
        const heights = await nav.locator('[data-career-graph="desktop"]').evaluateHandle(graph => {
          const values = new Set<string | null>();
          const observer = new MutationObserver(() => values.add(graph.getAttribute("height")));
          observer.observe(graph, { attributes: true, attributeFilter: ["height"] });
          return { values, observer };
        });
        await chooseFilter(education);
        await expect.poll(() => heights.evaluate(({ values }) => values.size)).toBeGreaterThan(2);
        await heights.evaluate(({ observer }) => observer.disconnect());
        await heights.dispose();
        await page.emulateMedia({ reducedMotion: "reduce" });
        expectFilter("experience", "education");
        await expect(profileRow).toBeVisible();
        await expect(nav.getByRole("status")).toHaveText(locale === "it" ? "1 risultato" : "1 result");
        await expect(nav.locator("li[data-entry] button", { hasText: "Master’s in AI" })).toBeVisible();
        await expect(nav.locator("li[data-entry] button", { hasText: "research/mobs-fbk" })).toHaveCount(0);
        await nav.locator("li[data-entry] button", { hasText: "Master’s in AI" }).click();
        await captureResults("education");
        await chooseFilter(projectResearch);
        expectFilter("work", "research");
        await expect(profileRow).toBeVisible();
        await expect(nav.getByRole("status")).toHaveText(locale === "it" ? "6 risultati" : "6 results");
        const coVoyager = nav.locator("li[data-entry] button", { hasText: "Co-Voyager" });
        await expect(coVoyager).toBeVisible();
        await expect(nav.locator("li[data-entry] button", { hasText: "Master’s in AI" })).toHaveCount(0);
        await coVoyager.click();
        expectFilter("work", "research");
        expect(new URL(page.url()).searchParams.get("project")).toBe("co-voyager");
        await chooseFilter(locale === "it" ? "Tutto" : "All");
        expectFilter(null, null);
        await page.goBack();
        expectFilter("work", "research");
        await page.goForward();
        expectFilter(null, null);
        if (width === 1280) {
          await expect(coVoyager).toHaveAttribute("aria-pressed", "true");
          await nav.evaluate(node => { node.scrollTop = 64; });
          expect(await nav.evaluate(node => node.scrollTop)).toBe(64);
          await chooseFilter(projectResearch);
          await expect(nav.getByRole("status")).toBeVisible();
          expect(await nav.evaluate(node => node.scrollTop)).toBe(64);
          const olderProject = nav.locator("li[data-entry] button").last();
          await olderProject.click();
          await expect(olderProject).toHaveAttribute("aria-pressed", "true");
          await page.reload();
          await expect(olderProject).toHaveAttribute("aria-pressed", "true");
          await expect(olderProject).toBeInViewport({ ratio: 1 });
          await openSearch.click();
          await search.fill("Python");
          await expect.poll(() => nav.evaluate(node => node.scrollTop)).toBe(0);
          await search.press("Escape");
          await expect(olderProject).toHaveAttribute("aria-pressed", "true");
          await expect(olderProject).toBeInViewport({ ratio: 1 });
          await nav.evaluate(node => { node.scrollTop = 64; });
          await chooseFilter(locale === "it" ? "Tutto" : "All");
          await expect(nav.getByRole("status")).toBeHidden();
          expect(await nav.evaluate(node => node.scrollTop)).toBe(64);
          await coVoyager.click();
        }
        await openSearch.click();
        await expect(search).toBeFocused();
        await captureSearch("open-focus");
        if (width === 390) {
          await page.keyboard.press("Shift+Tab");
          await expect(filterToggle).toBeFocused();
          await captureSearch("filter-focus");
          await search.focus();
        }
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
        await search.fill("Kessler");
        await expect(nav.locator("li[data-entry]")).toHaveCount(1);
        await captureSearch("older-branch");
        await nav.getByRole("button", { name: /LLM Interaction Simulator/ }).click();
        await expect(page.getByRole("heading", { name: "LLM Interaction Simulator", exact: true })).toBeVisible();
        if (width === 390) {
          await expect(nav.getByRole("status")).toBeHidden();
          await expect(search).toBeVisible();
          await expect(page.locator("[data-pdf-preview] [data-media-content]")).toHaveAttribute("data-loading", "false");
          await captureSearch("selected-collapsed");
        }
        await search.click();
        await search.fill("a1b2c3");
        await expect(profileRow).toBeHidden();
        await expect(nav.getByRole("status")).toHaveText(locale === "it" ? "Nessun risultato" : "No results");
        await captureSearch("empty");
        await page.getByRole("button", { name: locale === "it" ? "Chiudi ricerca" : "Close search" }).click();
        await expect(search).toBeHidden();
        await expect(openSearch).toBeFocused();
        await expect(nav.locator("li[data-entry] button", { hasText: "Master’s in AI" })).toBeVisible();
        await openSearch.press("Enter");
        await expect(search).toBeFocused();
        await search.press("Escape");
        await expect(openSearch).toBeFocused();
        await captureSearch("restored-focus");
        if (locale === "en") {
          await page.emulateMedia({ forcedColors: "active" });
          await filterToggle.press("Enter");
          await expect(all).toBeFocused();
          await expect(all).toHaveCSS("outline-width", "2px");
          await expect(all).toHaveCSS("outline-style", "dashed");
          if (width === 390) {
            await page.screenshot({ path: testInfo.outputPath(`journey-filter-open-${locale}-${viewport}-forced-colors.png`), animations: "disabled" });
          }
          await all.press("Escape");
          await expect(filterToggle).toBeFocused();
          await expect(filterToggle).toHaveCSS("outline-width", "2px");
          await openSearch.press("Enter");
          await expect(search).toBeFocused();
          await captureSearch("open-focus", "forced-colors");
          await search.press("Escape");
          await expect(openSearch).toBeFocused();
          await captureSearch("restored-focus", "forced-colors");
          await page.emulateMedia({ forcedColors: "none" });
        }
        if (width === 390) await page.setViewportSize({ width, height: 900 });
        for (const [slug, legacy, title, company, role] of [
          ["physiq", "amsterdam", "PhysIQ", "University of Amsterdam", "Thesis research"],
          ["llm-interaction-simulator", "mobs-fbk", "LLM Interaction Simulator", "Fondazione Bruno Kessler", "Research internship"],
        ]) {
          await page.goto(`/${locale}/about?experience=${legacy}`);
          await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", `https://www.mstefan.dev/${locale}/about?project=${slug}`);
          await expect(page.locator('meta[property="og:image"]')).toHaveAttribute("content", `https://www.mstefan.dev/${locale}/about/share-image?project=${slug}`);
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
          if (legacy === "mobs-fbk") {
            const coVoyager = nav.getByRole("button", { name: /^Co-Voyager/ });
            const rec = nav.getByRole("button", { name: /^Referring Expression Comprehension/ });
            await expect(coVoyager).toBeVisible();
            await expect(rec).toBeVisible();
            const center = async (selector: string) => nav.locator(selector).evaluate(element => {
              const { top, height } = element.getBoundingClientRect();
              return top + height / 2;
            });
            const coVoyagerY = await center('[data-project-dot="project:co-voyager"]');
            const recY = await center('[data-project-dot="project:referring-expression-comprehension"]');
            const internshipY = await center('svg [data-career-branch][data-highlighted="true"] [data-career-head]');
            expect(coVoyagerY).toBeLessThan(recY);
            expect(internshipY - recY).toBeGreaterThan(10);
            if (width === 1280) {
              const coVoyagerDot = nav.locator('[data-project-dot="project:co-voyager"]');
              const captureDot = (state: string, mode = theme) => nav.screenshot({
                path: testInfo.outputPath(`journey-junction-dot-${state}-desktop-${mode}.png`), animations: "disabled",
              });
              await coVoyagerDot.hover();
              await expect(coVoyager.locator("strong")).toHaveCSS("text-decoration-line", "underline");
              await captureDot("co-voyager");
              await nav.locator('[data-project-dot="project:referring-expression-comprehension"]').hover();
              await expect(coVoyager.locator("strong")).toHaveCSS("text-decoration-line", "none");
              await expect(rec.locator("strong")).toHaveCSS("text-decoration-line", "underline");
              await captureDot("rec");
              await page.mouse.move(0, 0);
              await expect(rec.locator("strong")).toHaveCSS("text-decoration-line", "none");
              await expect(row.locator("strong")).toHaveCSS("text-decoration-line", "underline");
              await captureDot("exit");
              if (theme === "light") {
                await page.emulateMedia({ forcedColors: "active" });
                await coVoyagerDot.hover();
                await expect(coVoyager.locator("strong")).toHaveCSS("text-decoration-line", "underline");
                await captureDot("co-voyager", "forced-colors");
                await page.mouse.move(0, 0);
                await page.emulateMedia({ forcedColors: "none" });
              }
            }
            await coVoyager.focus();
            await page.keyboard.press("Tab");
            await expect(rec).toBeFocused();
            await expect(rec).toHaveCSS("outline-width", "2px");
            await expect(rec).toHaveCSS("outline-offset", "-2px");
            await nav.screenshot({ path: testInfo.outputPath(`journey-junction-focus-${viewport}-${theme}.png`), animations: "disabled" });
            if (theme === "light") {
              await page.emulateMedia({ forcedColors: "active" });
              await expect(rec).toHaveCSS("outline-style", "solid");
              await nav.screenshot({ path: testInfo.outputPath(`journey-junction-focus-${viewport}-forced-colors.png`), animations: "disabled" });
              await page.emulateMedia({ forcedColors: "none" });
            }
          }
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
              await expect(main).toHaveAttribute("data-career-selectable", "true");
              const today = main.locator("[data-career-today-mark]");
              await today.click();
              await expect(page).toHaveURL(new RegExp(`/about\\?show=work$`));
              await expect(page.locator("#career-story h2")).toHaveText(profileTitle);
              await expandJourney(page, locale);
              const researchBranch = nav.locator(`[data-career-branch="${branchKey}"]`);
              await expect(researchBranch).toHaveAttribute("data-career-selectable", "true");
              await researchBranch.locator("[data-career-head]").click({ timeout: 5000 });
              await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
            }
          }
          await expandJourney(page, locale);
          await chooseFilter(locale === "it" ? "Progetti" : "Projects");
          await chooseFilter(locale === "it" ? "Esperienze" : "Experience");
          expect(new URL(page.url()).searchParams.get("show")).toBe("experience");
          if (legacy === "mobs-fbk") {
            await expect(nav.locator('[data-project-dot="project:co-voyager"]')).toHaveCSS("opacity", "0");
            await expect(nav.locator('[data-project-dot="project:referring-expression-comprehension"]')).toHaveCSS("opacity", "0");
            await expect(row).toHaveAttribute("aria-pressed", "true");
            await nav.screenshot({ path: testInfo.outputPath(`journey-junction-experience-${viewport}-${theme}.png`), animations: "disabled" });
          }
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
          if (legacy === "mobs-fbk") {
            const related = await relations.getByRole("link").allTextContents();
            const coVoyager = related.findIndex(label => label.startsWith("Co-Voyager"));
            const rec = related.findIndex(label => label.startsWith("Referring Expression Comprehension"));
            const internship = related.findIndex(label => label.startsWith(title));
            expect(coVoyager).toBeGreaterThanOrEqual(0);
            expect(rec).toBeGreaterThan(coVoyager);
            expect(internship).toBeGreaterThan(rec);
            await relations.screenshot({ path: testInfo.outputPath(`journey-degree-projects-${viewport}-${theme}.png`), animations: "disabled" });
          }
          await expect(research).toHaveAttribute("data-journey-kind", "experience");
          await expect(research.locator("svg.lucide-git-branch")).toHaveCount(1);
          const pruning = relations.getByRole("link", { name: /^Pruning & ToM/ });
          await expect(pruning).toHaveAttribute("data-journey-kind", "project");
          await expect(pruning.locator("svg.lucide-git-commit-horizontal")).toHaveCount(1);
          await page.mouse.move(0, 0);
          const projectColor = await pruning.locator("svg").evaluate(icon => getComputedStyle(icon).color);
          await expect(research.locator("svg")).not.toHaveCSS("color", projectColor);
          await expect(research).toHaveCSS("border-inline-start-width", "0px");
          await expect(pruning).toHaveCSS("border-inline-start-width", "0px");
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
        await page.mouse.move(0, 0);
        await expect(backlink.locator("svg")).not.toHaveCSS("color", await backlink.evaluate(link => getComputedStyle(link).color));
        await expect(backlink.locator("span").first()).toHaveCSS("color", await backlink.evaluate(link => getComputedStyle(link).color));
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
        await addUndatedExperience();
        if (width === 390) await page.setViewportSize({ width: 320, height: 900 });
        await page.goto(`/${locale}/about`);
        await openSearch.click();
        for (const { category, query, title, state } of [
          { category: locale === "it" ? "Esperienze" : "Experience", query: "Mentoring", title: "Mentoring", state: "undated-experience" },
          { category: projectResearch, query: "Kessler", title: "LLM Interaction Simulator", state: "project" },
        ]) {
          await search.fill(query);
          await chooseFilter(category);
          const result = nav.locator("li[data-entry] button");
          await expect(result).toHaveCount(1);
          await expect(result).toContainText(title);
          await result.focus();
          await page.keyboard.press("Shift+Tab");
          await page.keyboard.press("Tab");
          await expect(result).toBeFocused();
          await expect(result).toHaveCSS("outline-width", "2px");
          await captureSearch(`${state}-focus`);
          await page.keyboard.press("Enter");
          await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
          await expect(search).toHaveValue(query);
          if (state === "project") {
            expectFilter("work", "research");
            await expect(page.locator("[data-pdf-preview] [data-media-content]")).toHaveAttribute("data-loading", "false");
          }
          await captureSearch(`${state}-selected`);
        }
        await seedPortfolio("multiple");
        await page.goto(`/${locale}/about?show=work&project=mstefan-dev`);
        await expandJourney(page, locale);
        await expect(profileRow).toBeVisible();
        await profileRow.click();
        await expect(page.locator("#career-story h2")).toHaveText(profileTitle);
        expect(new URL(page.url()).searchParams.get("show")).toBe("work");
        expect(new URL(page.url()).searchParams.get("project")).toBeNull();
        const profileRelations = page.getByRole("region", { name: locale === "it" ? "Progetti ed esperienze" : "Projects and experiences" });
        const directExperiences = profileRelations.locator('[data-journey-kind="experience"]');
        const directProjects = profileRelations.locator('[data-journey-kind="project"]');
        await expect(directExperiences).toHaveCount(2);
        await expect(directExperiences.filter({ hasText: "Master’s in AI" })).toHaveAttribute("href", `/${locale}/about?experience=trento-master&show=work`);
        await expect(directExperiences.filter({ hasText: "Mentoring" })).toHaveAttribute("href", `/${locale}/about?experience=mentoring&show=work`);
        await expect(directProjects).toHaveCount(2);
        const directWebsite = directProjects.filter({ hasText: "mstefan.dev" });
        await expect(directWebsite).toHaveAttribute("href", `/${locale}/about?project=mstefan-dev&show=work`);
        await expect(directWebsite.locator("svg.lucide-git-commit-horizontal")).toHaveCount(1);
        await expect(directProjects.filter({ hasText: "The Karakal Times" })).toHaveAttribute("href", `/${locale}/about?project=the-karakal-times&show=work`);
        await expect(directExperiences.locator("svg.lucide-git-branch")).toHaveCount(2);
        if (width === 390) {
          const degree = directExperiences.filter({ hasText: "Master’s in AI" });
          const [title, school] = await degree.locator("span").evaluateAll(parts => parts.map(part => part.getBoundingClientRect().toJSON()));
          expect(school.top).toBeGreaterThanOrEqual(title.bottom);
        }
        await expect(profileRelations.getByRole("link", { name: /LLM Interaction Simulator|Thesis research|Research internship/ })).toHaveCount(0);
        await directWebsite.click();
        await expect(page.locator("#selected-work-title")).toHaveText("mstefan.dev");
        await page.goBack();
        await expect(page.locator("#career-story h2")).toHaveText(profileTitle);
        await directExperiences.filter({ hasText: "Master’s in AI" }).click();
        await expect(page.locator("#career-story h2")).toHaveText("Master’s in AI");
      } finally {
        try {
          await restoreCareer();
        } finally {
          await seedPortfolio("multiple");
        }
      }
    });

}
}
