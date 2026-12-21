import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import { installOfflineReview } from "./offline-review";

test.use({ video: "off" });

async function authenticate(request: APIRequestContext) {
  const password = process.env.VISUAL_CAREER_PASSWORD;
  if (!password) throw new Error("An isolated career fixture password is required");
  const data = { email: "visual-career@example.invalid", password };
  if ((await request.post("/api/users/login", { data })).ok()) return;
  expect((await request.post("/api/users/first-register", { data })).status()).toBe(200);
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
      await authenticate(request);
      await page.emulateMedia({ reducedMotion: "reduce" });
      const original = await request.get(`/api/globals/career?locale=${locale}&draft=false`);
      expect(original.status()).toBe(200);
      const { jobs } = await original.json();
      const publish = (value: unknown) => request.post(`/api/globals/career?locale=${locale}&publishSpecificLocale=${locale}`, { data: { jobs: value, _status: "published" } });
      const seeds = [
        { branchName: "education/trento-master", role: "Master’s in AI", company: "Università di Trento", startDate: "2022-09-01", endDate: "2025-03-01", summary: "Degree fixture", color: "#1267ab" },
        { branchName: "research/amsterdam", parentBranchName: "education/trento-master", role: "Thesis research", company: "University of Amsterdam", startDate: "2024-09-01", endDate: "2024-12-01", summary: "Research fixture", color: "#f4a55d" },
        { branchName: "research/mobs-fbk", parentBranchName: "education/trento-master", role: "Research internship", company: "Fondazione Bruno Kessler", startDate: "2024-05-01", endDate: "2024-07-01", summary: "Internship fixture", color: "#c77835" },
      ];
      try {
        expect((await publish(seeds)).status()).toBe(200);
        const nav = page.getByRole("navigation", { name: locale === "it" ? "Esperienze e progetti" : "Experience and projects", exact: true });
        for (const [slug, legacy, title, company] of [
          ["physiq", "amsterdam", "PhysIQ", "University of Amsterdam"],
          ["llm-interaction-simulator", "mobs-fbk", "LLM Interaction Simulator", "Fondazione Bruno Kessler"],
        ]) {
          await page.goto(`/${locale}/about?experience=${legacy}`);
          await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
          await expect(page.locator("[data-work-content]")).toContainText(company);
          await expandJourney(page, locale);
          const row = nav.locator("li[data-entry] button", { has: page.locator("strong", { hasText: new RegExp(`^${title}$`) }) });
          await expect(row).toHaveCount(1);
          await expect(row).toHaveAttribute("aria-pressed", "true");
          await expect(row).toContainText(`research/${legacy}`);
          await expect(nav.locator("li[data-entry] button", { hasText: `research/${legacy}` })).toHaveCount(1);
          for (const filter of ["experience", "work"]) {
            await page.goto(`/${locale}/about?show=${filter}&project=${slug}`);
            await expandJourney(page, locale);
            await expect(row).toBeVisible();
            await expect(row).toHaveAttribute("aria-pressed", "true");
            await row.click();
            await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
          }
          await expandJourney(page, locale);
          const filters = page.getByRole("group", { name: locale === "it" ? "Filtra percorso" : "Filter journey" });
          await filters.getByRole("button", { name: locale === "it" ? "Esperienze" : "Experience", exact: true }).click();
          await filters.getByRole("button", { name: locale === "it" ? "Lavori" : "Work", exact: true }).click();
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
          await expect(relations.getByRole("link", { name: /^Lecture Summarizer/ })).toHaveCount(1);
          await research.click();
          await expect(page).toHaveURL(new RegExp(`/about\\?project=${slug}$`));
          await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
        }
        await page.goto(`/${locale}/projects?project=PhysIQ`);
        await expect(page).toHaveURL(new RegExp(`/about\\?project=physiq$`));
        await expect(page.getByRole("heading", { name: "PhysIQ", exact: true })).toBeVisible();
        if ((locale === "en" && width === 1280) || (locale === "it" && width === 390)) {
          await page.screenshot({ path: testInfo.outputPath(`unified-research-${locale}-${width}.png`), fullPage: true });
        }
        await page.goto(`/${locale}/about?show=work&project=pruning-tom`);
        await page.locator('[data-journey-kind="experience"]').click();
        await expect(page).toHaveURL(new RegExp(`/about\\?experience=trento-master$`));
        await expect(page.locator("#career-story h2")).toHaveText("Master’s in AI");
      } finally {
        expect((await publish(jobs)).status()).toBe(200);
        await writeFile(process.env.VISUAL_NOTION_FIXTURE_STATE!, "multiple");
      }
    });

}
}
