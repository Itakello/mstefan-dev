import { expect, test } from "@playwright/test";
import { expectAccessible } from "./accessibility";
import { installOfflineReview } from "./offline-review";
import { stablePage } from "./visual-ready";

test.use({ video: "off" });

for (const locale of ["en", "it"] as const) {
  for (const theme of ["light", "dark"] as const) {
    for (const width of [1280, 390]) {
      test(`activity ${locale} ${theme} ${width} visitor journey`, async ({ page, context }, testInfo) => {
        const it = locale === "it";
        await installOfflineReview(context);
        await page.setViewportSize({ width, height: 900 });
        await page.addInitScript(value => localStorage.setItem("theme", value), theme);
        const errors: string[] = [];
        page.on("pageerror", error => errors.push(error.message));
        await page.goto(`/${locale}`);
        await stablePage(page);
        await expect(page.getByRole("heading", { name: it ? "Sviluppo in pubblico" : "Building in public" })).toBeVisible();
        await page.getByRole("link", { name: it ? "Esplora l’attività" : "Explore my activity" }).click();
        await expect(page).toHaveURL(new RegExp(`/${locale}/activity$`));
        await stablePage(page);
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(it ? "Attività" : "Activity");
        await expect(page.locator("html")).toHaveClass(theme === "dark" ? /dark/ : /^$/);
        const merged = page.locator("section").filter({ has: page.getByRole("heading", { level: 3, name: it ? "Pull request integrate" : "Pull requests merged", exact: true }) }).last();
        await expect(merged).toContainText("30");
        const graph = merged.getByRole("img");
        const monthly = await graph.getAttribute("aria-label");
        await page.getByRole("button", { name: it ? "Cumulativa" : "Cumulative", exact: true }).click();
        await expect(graph).not.toHaveAttribute("aria-label", monthly!);
        const plot = merged.getByRole("group", { name: /Use arrow keys|Usa le frecce/ });
        await plot.focus();
        await plot.press("End");
        await expect(plot.getByRole("status")).toContainText("30");
        await plot.press("ArrowLeft");
        await expect(plot.getByRole("status")).toContainText("19");
        await plot.press("Escape");
        await expect(plot.getByRole("status")).toHaveCount(0);
        const bounds = await plot.boundingBox();
        await plot.hover({ position: { x: bounds!.width - 1, y: bounds!.height / 2 } });
        await expect(plot.getByRole("status")).toContainText("30");
        await expect(page.getByText(it ? "Mostra i valori" : "Show values", { exact: true })).toHaveCount(0);
        await page.getByRole("button", { name: it ? "Mensile" : "Monthly", exact: true }).click();
        const tokens = page.locator("section").filter({ has: page.getByRole("heading", { level: 3, name: it ? "Token Codex" : "Codex tokens", exact: true }) }).last();
        const tokenPlot = tokens.getByRole("group", { name: /Use arrow keys|Usa le frecce/ });
        await tokenPlot.focus();
        await tokenPlot.press("End");
        await expect(tokenPlot.getByRole("status")).toContainText(it ? "4 Mln" : "4M");
        if ((locale === "en" && theme === "dark") || (locale === "it" && theme === "light")) {
          await page.screenshot({ path: testInfo.outputPath(`activity-tooltip-${locale}-${theme}-${width}.png`), fullPage: true });
        }
        await tokenPlot.press("Escape");
        await page.getByRole("combobox", { name: it ? "Anno" : "Year" }).selectOption("2025");
        await expect(merged).toContainText("8");
        await page.getByRole("combobox", { name: it ? "Anno" : "Year" }).selectOption("2026");
        const incident = page.locator("section").filter({ has: page.getByRole("heading", { level: 3, name: it ? "Tasso di fallimento dei rilasci osservati" : "Observed release failure rate", exact: true }) }).last();
        await expect(incident).toContainText("50%");
        await expect(incident).toContainText(/2\s*\/\s*4/);
        await expect(incident.getByRole("img")).toHaveAttribute("aria-label", /2026-12-21 (unavailable|non disponibile)/);
        await expect(page.getByRole("heading", { name: /Claude Code|Model evolution|Evoluzione dei modelli|Median change lead time|Tempo mediano commit/ })).toHaveCount(0);
        await page.getByRole("button", { name: "Notion OS", exact: true }).click();
        await expect(incident).toContainText("25%");
        const recovery = page.locator("section").filter({ has: page.getByRole("heading", { level: 3, name: it ? "Tempo di ripristino dopo un rilascio fallito" : "Failed deployment recovery time", exact: true }) }).last();
        await expect(recovery).toContainText("2m 0s");
        await page.getByRole("button", { name: it ? "Sito web" : "Website", exact: true }).click();
        const frequency = page.getByRole("img", { name: new RegExp(it ? "Frequenza dei rilasci" : "Deployment frequency") });
        await expect(frequency).toHaveAttribute("aria-label", /2026-12-21 (unavailable|non disponibile)/);
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
        await page.screenshot({ path: testInfo.outputPath(`activity-${locale}-${theme}-${width}.png`), fullPage: true });
        await expectAccessible(page, testInfo, `activity-${locale}-${theme}-${width}`);
        expect(errors).toEqual([]);
      });
    }
  }
}
