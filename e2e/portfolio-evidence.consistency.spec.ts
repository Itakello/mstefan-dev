import { expect, test } from "@playwright/test";
import { mkdir, readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { seedPortfolio } from "./portfolio-fixture";
import { installOfflineReview } from "./offline-review";
import { websiteScreenshotPaths } from "../lib/websiteScreenshots";

let previousFixtureState: string;
test.beforeEach(async () => { previousFixtureState = await readFile(process.env.VISUAL_PAYLOAD_FIXTURE_STATE!, "utf8"); });
test.afterEach(async () => { await seedPortfolio(previousFixtureState.trim()); });

for (const size of ["desktop", "mobile"] as const) {
  for (const theme of ["light", "dark"] as const) {
    test(`${size} ${theme}: academic projects and expanded portraits`, async ({ page, context, request }, testInfo) => {
      test.setTimeout(120_000);
      await installOfflineReview(context);
      await seedPortfolio("academic-projects");
      const credentials = { email: "visual-career@example.invalid", password: process.env.VISUAL_CAREER_PASSWORD! };
      if (!(await request.post("/api/users/login", { data: credentials })).ok()) {
        expect((await request.post("/api/users/first-register", { data: credentials })).status()).toBe(200);
      }
      const original = await (await request.get("/api/globals/career?locale=en&draft=false")).json();
      const photo = await request.post("/api/media?locale=en", { multipart: {
        file: { name: `academic-portrait-${size}-${theme}.jpg`, mimeType: "image/jpeg", buffer: await readFile("tests/fixtures/bachelor-portrait.jpeg") },
        _payload: JSON.stringify({ alt: "Academic experience portrait" }),
      } });
      expect(photo.status()).toBe(201);
      const chart = await request.post("/api/media?locale=en", { multipart: {
        file: { name: `livepeople-${size}-${theme}.png`, mimeType: "image/png", buffer: await readFile("tests/fixtures/livepeople-activities-per-time.png") },
        _payload: JSON.stringify({ alt: "LivePeople activity distribution" }),
      } });
      expect(chart.status()).toBe(201);
      const publish = (jobs: unknown, assets: unknown) => request.post("/api/globals/career?locale=en&publishSpecificLocale=en", { data: { jobs, assets, _status: "published" } });
      expect((await publish([
        { branchName: "education/trento-bachelor", company: "Università di Trento", role: "Bachelor’s in Computer Science", startDate: "2019-09-01", endDate: "2022-09-01", summary: "Bachelor’s degree and thesis research." },
        { branchName: "education/trento-master", company: "Università di Trento", role: "Master’s in AI", startDate: "2022-09-01", endDate: "2025-03-01", summary: "Master’s degree and Grounded Language Processing course." },
        { branchName: "research/seminar", parentBranchName: "education/trento-master", company: "Sample Research Group", role: "Research seminar", startDate: "2023-02-01", endDate: "2023-06-01", summary: "Research seminar and discussion.", color: "#f4a55d" },
        { branchName: "work/trento-internship", company: "Università di Trento", role: "Data Processing Engineer", startDate: "2022-04-01", endDate: "2023-05-01", summary: "LivePeople research.\n\nI used pandas-profiling to generate reports for the researchers.\n\nThe report shows the activity distribution." },
      ], [
        { branchName: "education/trento-bachelor", photo: (await photo.json()).doc.id },
        { branchName: "work/trento-internship", photo: (await chart.json()).doc.id },
      ])).status()).toBe(200);
      try {
        await page.setViewportSize(size === "desktop" ? { width: 1280, height: 900 } : { width: 390, height: 844 });
        await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
        await page.addInitScript(value => localStorage.setItem("theme", value), theme);
        for (const [slug, title] of [["explainable-ai", "Explainable AI"], ["co-voyager", "Co-Voyager"]]) {
          await page.goto(`/en/about?project=${slug}`);
          await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
          const relation = page.locator('#journey-detail a[data-journey-kind="experience"]');
          await expect(relation).toHaveAttribute("href", `/en/about?experience=trento-${slug === "explainable-ai" ? "bachelor" : "master"}`);
          await expect(page.getByRole("heading", { name: "Resources", exact: true })).toBeVisible();
          const media = page.locator("[data-media-preview]");
          await expect.poll(() => media.locator("img").first().evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
          await page.evaluate(() => document.fonts.ready);
          const directory = `.artifacts/playwright/academic-project-states/${slug}-${size}-${theme}`;
          await mkdir(directory, { recursive: true });
          const images = [`${directory}/detail.png`];
          await page.screenshot({ path: images[0], fullPage: true, animations: "disabled" });
          const next = media.getByRole("button", { name: "Next preview", exact: true });
          for (let index = 0; index < (slug === "explainable-ai" ? 3 : 4); index++) {
            if (index > 0) await next.click();
            await expect.poll(() => media.locator("img").first().evaluate(image => (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0)).toBe(true);
            if (size === "desktop") {
              await media.locator("[data-media-enlarge]").click();
              await expect(page.locator("dialog:modal")).toBeVisible();
              await expect(media.locator("img").first()).toBeInViewport({ ratio: 1 });
            }
            const capture = `${directory}/image-${index}.png`;
            await page.screenshot({ path: capture, fullPage: size === "mobile", animations: "disabled" });
            images.push(capture);
            if (size === "desktop") await page.keyboard.press("Escape");
          }
          if (size === "desktop") {
            const resources = page.getByRole("region", { name: "Resources", exact: true });
            await resources.scrollIntoViewIfNeeded();
            await expect(relation).toBeInViewport({ ratio: 1 });
            for (const link of await resources.getByRole("link").all()) await expect(link).toBeInViewport({ ratio: 1 });
            const capture = `${directory}/resources.png`;
            await page.screenshot({ path: capture, animations: "disabled" });
            images.push(capture);
          }
          execFileSync("ffmpeg", ["-loglevel", "error", "-y", ...images.flatMap(image => ["-i", image]), "-filter_complex", `vstack=inputs=${images.length}`, "-frames:v", "1", "-threads", "1", testInfo.outputPath(`${slug}-${size}-${theme}.png`)]);
          await media.getByRole("button", { name: "Paper", exact: true }).click();
          const paper = media.locator("[data-document-stage]");
          await expect(paper).toHaveAttribute("aria-busy", "false", { timeout: 30000 });
          await expect(paper.locator("[data-media-content]")).toHaveCSS("opacity", "1");
          await expect(paper.locator("[data-document-text]")).toContainText(slug === "explainable-ai" ? /CINCER|Debugging/i : /Grounded Language Processing/i);
          await paper.evaluate(node => node.scrollIntoView({ block: "center", inline: "nearest" }));
          await expect(paper.locator("canvas")).toBeInViewport({ ratio: 0.98 });
          await page.screenshot({ path: testInfo.outputPath(`work-media-${slug}-paper-${size}-${theme}.png`), animations: "disabled" });
        }
        await page.goto("/en/about?experience=trento-master");
        const child = page.getByRole("region", { name: "Projects and experiences" }).getByRole("link", { name: /Research seminar/ });
        await expect(child).toHaveAttribute("data-journey-kind", "experience");
        await child.scrollIntoViewIfNeeded();
        await expect(child).toBeInViewport({ ratio: 1 });
        await page.screenshot({ path: testInfo.outputPath(`experience-child-relation-${size}-${theme}.png`), animations: "disabled" });
        await child.click();
        const parent = page.getByRole("region", { name: "Related experience" }).getByRole("link", { name: /Master’s in AI/ });
        await expect(parent).toHaveAttribute("href", "/en/about?experience=trento-master");
        await page.keyboard.press("Tab");
        await parent.focus();
        await parent.scrollIntoViewIfNeeded();
        await expect(parent).toBeFocused();
        await expect.poll(() => parent.evaluate(node => node.matches(":focus-visible"))).toBe(true);
        await expect(parent).toBeInViewport({ ratio: 1 });
        await page.screenshot({ path: testInfo.outputPath(`experience-parent-relation-focus-${size}-${theme}.png`), animations: "disabled" });
        if (size === "mobile") await page.setViewportSize({ width: 320, height: 844 });
        const chartDirectory = `.artifacts/playwright/internship-chart-states/${size}-${theme}`;
        await mkdir(chartDirectory, { recursive: true });
        const panels: string[] = [];
        for (const mode of ["inline", "expanded"]) {
          await page.goto("/en/about?experience=trento-internship");
          const media = page.locator("#career-story [data-media-preview]");
          await expect(media.locator("figure")).toHaveAttribute("aria-busy", "false");
          await expect(media.locator("dialog, [data-standalone-photo]")).toHaveCount(0);
          const download = media.locator("[data-media-download]");
          await expect(download).toHaveCount(1);
          if (mode === "expanded") {
            await media.locator("[data-media-enlarge]").click();
            await expect(page.locator("dialog:modal")).toHaveCount(1);
          }
          const source = await download.getAttribute("data-download-url");
          await page.route(`**${source}`, route => route.fulfill({ status: 503, body: "Synthetic download failure" }));
          const capture = async (control: typeof download, state: string) => {
            await page.keyboard.press("Tab");
            await control.focus();
            await control.evaluate(node => node.scrollIntoView({ block: "center", inline: "nearest" }));
            await expect.poll(() => control.evaluate(node => node.matches(":focus-visible"))).toBe(true);
            await expect(control).toHaveCSS("outline-style", "solid");
            await expect(control).toHaveCSS("outline-width", "2px");
            await expect(control).toBeInViewport({ ratio: 0.98 });
            if (mode === "expanded") {
              expect(await control.evaluate(node => {
                const bounds = node.getBoundingClientRect();
                const frame = node.closest("dialog")!.getBoundingClientRect();
                return bounds.right <= frame.right - 2 && bounds.bottom <= frame.bottom - 2;
              })).toBe(true);
            }
            const file = `${chartDirectory}/${mode}-${state}.png`;
            await page.screenshot({ path: file, animations: "disabled" });
            panels.push(file);
          };
          await capture(download, "download-focus");
          if (theme === "light") {
            await page.emulateMedia({ forcedColors: "active" });
            await capture(download, "forced-download-focus");
            await page.emulateMedia({ forcedColors: "none" });
          }
          await download.click();
          const status = media.getByRole("status");
          await expect(status).toContainText("Download failed.");
          await expect(download).toBeEnabled();
          const recovery = status.getByRole("link", { name: "Open image" });
          await capture(recovery, "recovery-focus");
          if (theme === "light") {
            await page.emulateMedia({ forcedColors: "active" });
            await capture(recovery, "forced-colors");
            await page.emulateMedia({ forcedColors: "none" });
          }
          await page.unroute(`**${source}`);
        }
        execFileSync("ffmpeg", ["-loglevel", "error", "-y", ...panels.flatMap(file => ["-i", file]), "-filter_complex", `vstack=inputs=${panels.length}`, "-frames:v", "1", "-threads", "1", testInfo.outputPath(`work-media-internship-chart-${size}-${theme}.png`)]);
        if (size === "mobile") await page.setViewportSize({ width: 390, height: 844 });
        // A short desktop viewport exercises the portrait modal's height constraint.
        if (size === "desktop") await page.setViewportSize({ width: 1280, height: 600 });
        for (const [name, query] of [["profile", ""], ["role", "?experience=trento-bachelor"]]) {
          await page.goto(`/en/about${query}`);
          await expect(page.locator("#career-story .repo-toolbar-ref")).toHaveText(name === "role" ? "education/trento-bachelor" : "master");
          const portrait = page.locator("[data-standalone-photo]").first();
          await expect.poll(() => portrait.locator("img").evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
          await portrait.locator("[data-media-enlarge]").click();
          await expect(page.locator("dialog:modal")).toBeVisible();
          await page.evaluate(() => document.fonts.ready);
          await page.screenshot({ path: testInfo.outputPath(`portrait-${name}-expanded-${size}-${theme}.png`), animations: "disabled" });
          await page.keyboard.press("Escape");
          await expect(portrait.locator("[data-media-enlarge]")).toBeFocused();
          if (name === "role") {
            if (size === "mobile") await page.setViewportSize({ width: 320, height: 844 });
            else await portrait.locator("[data-media-enlarge]").click();
            const download = portrait.locator("[data-media-download]");
            const focusControls = size === "mobile"
              ? [["inline-download", download], ["inline-enlarge", portrait.locator("[data-media-enlarge]")]] as const
              : [["expanded-download", download]] as const;
            for (const forcedColors of theme === "light" ? ["none", "active"] as const : ["none"] as const) {
              await page.emulateMedia({ forcedColors });
              for (const [label, control] of focusControls) {
                await page.keyboard.press("Tab");
                await control.focus();
                await control.evaluate(node => node.scrollIntoView({ block: "center", inline: "nearest" }));
                await expect(control).toBeFocused();
                await expect.poll(() => control.evaluate(node => node.matches(":focus-visible"))).toBe(true);
                await expect(control).toHaveCSS("outline-style", "solid");
                await expect(control).toHaveCSS("outline-width", "2px");
                await expect(control).toHaveCSS("outline-offset", "-2px");
                await expect(control).toBeInViewport({ ratio: 0.98 });
                const suffix = forcedColors === "active" ? "forced-colors" : theme;
                await page.screenshot({ path: testInfo.outputPath(`work-media-portrait-${label}-focus-${size}-${suffix}.png`), animations: "disabled" });
              }
            }
            await page.emulateMedia({ forcedColors: "none" });
            const source = await download.getAttribute("data-download-url");
            await page.route(`**${source}`, route => route.fulfill({ status: 503, body: "Synthetic download failure" }));
            await download.click();
            const status = portrait.getByRole("status");
            const fallback = status.getByRole("link", { name: "Open image" });
            await expect(status).toContainText("Download failed.");
            await expect(download).toBeEnabled();
            await page.keyboard.press("Tab");
            await fallback.focus();
            await expect.poll(() => fallback.evaluate(node => node.matches(":focus-visible"))).toBe(true);
            await expect(fallback).toHaveCSS("outline-style", "solid");
            await expect(fallback).toHaveCSS("outline-offset", "-2px");
            await status.evaluate(node => node.scrollIntoView({ block: "center", inline: "nearest" }));
            for (const control of [download, status, fallback]) {
              await expect(control).toBeInViewport({ ratio: 0.98 });
              expect(await control.evaluate(node => {
                const bounds = node.getBoundingClientRect();
                const frame = node.closest("figure")!.getBoundingClientRect();
                return bounds.left >= frame.left && bounds.right <= frame.right && bounds.bottom <= frame.bottom
                  && bounds.left >= -1 && bounds.top >= -1 && bounds.right <= window.innerWidth + 1 && bounds.bottom <= window.innerHeight + 1;
              })).toBe(true);
            }
            await page.screenshot({ path: testInfo.outputPath(`portrait-download-failed-${size}-${theme}.png`), animations: "disabled" });
            if (theme === "light") {
              await page.emulateMedia({ forcedColors: "active" });
              await expect(fallback).toBeFocused();
              await expect(fallback).toHaveCSS("outline-style", "solid");
              await page.screenshot({ path: testInfo.outputPath(`work-media-portrait-recovery-link-focus-${size}-forced-colors.png`), animations: "disabled" });
              await page.emulateMedia({ forcedColors: "none" });
            }
            await page.unroute(`**${source}`);
            if (size === "desktop") await page.keyboard.press("Escape");
          }
        }
      } finally {
        expect((await publish(original.jobs, original.assets)).status()).toBe(200);
      }
    });
  }
}

test("image download focus, busy and failure feedback", async ({ page, context }, testInfo) => {
  await installOfflineReview(context);
  await seedPortfolio("academic-projects");
  await page.goto("/en/about?project=explainable-ai");
  const button = page.locator("[data-media-download]");
  await expect.poll(() => page.locator("[data-media-preview] img").first().evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await button.focus();
  await button.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("image-download-forced-colors-focus.png"), fullPage: true, animations: "disabled" });
  await page.emulateMedia({ forcedColors: "none" });
  const url = await button.getAttribute("data-download-url");
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  await page.route(`**${url}`, async route => { await waiting; await route.fulfill({ status: 503, body: "Synthetic download failure" }); });
  await button.click();
  await expect(button).toHaveAttribute("aria-busy", "true");
  await page.screenshot({ path: testInfo.outputPath("image-download-busy.png"), fullPage: true, animations: "disabled" });
  release();
  await expect(page.getByRole("status").filter({ hasText: "Download failed." })).toBeVisible();
  await expect(button).toBeEnabled();
  await page.screenshot({ path: testInfo.outputPath("image-download-failed.png"), fullPage: true, animations: "disabled" });
});

for (const theme of ["light", "dark"] as const) {
  test(`320px ${theme}: image download failure remains readable`, async ({ page, context }, testInfo) => {
    await installOfflineReview(context);
    await seedPortfolio("academic-projects");
    await page.setViewportSize({ width: 320, height: 844 });
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.addInitScript(value => localStorage.setItem("theme", value), theme);
    await page.goto("/it/about?project=explainable-ai");
    await expect.poll(() => page.locator("[data-media-preview] img").first().evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    const toolbar = page.locator("[data-media-preview] .media-toolbar");
    const download = toolbar.locator("[data-media-download]");
    const source = await download.getAttribute("data-download-url");
    await page.route(`**${source}`, route => route.fulfill({ status: 503, body: "Synthetic download failure" }));
    await download.click();
    const status = toolbar.getByRole("status");
    await expect(status).toContainText("Download non riuscito.");
    await expect(status.getByRole("link", { name: "Apri immagine" })).toBeVisible();
    await expect(download).toBeEnabled();
    await expect(toolbar.locator("[data-media-enlarge]")).toBeVisible();
    await toolbar.scrollIntoViewIfNeeded();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`image-download-failed-320-${theme}.png`), animations: "disabled" });

    await seedPortfolio("publication");
    await page.goto("/it/about?project=plantalot");
    const single = page.locator("[data-media-preview] .media-toolbar");
    const caption = single.locator(".gallery-caption:only-child");
    await expect(caption).toBeVisible();
    await expect.poll(() => page.locator("[data-media-preview] img").first().evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    const singleDownload = single.locator("[data-media-download]");
    const singleSource = await singleDownload.getAttribute("data-download-url");
    await page.route(`**${singleSource}`, route => route.fulfill({ status: 503, body: "Synthetic download failure" }));
    await singleDownload.click();
    await expect(single.getByRole("status")).toContainText("Download non riuscito.");
    await expect(single.getByRole("link", { name: "Apri immagine" })).toBeVisible();
    await expect(singleDownload).toBeEnabled();
    await expect(single.locator("[data-media-enlarge]")).toBeVisible();
    await single.evaluate(node => node.scrollIntoView({ block: "center", inline: "nearest" }));
    await expect(caption).toBeInViewport({ ratio: 0.98 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`work-media-single-image-download-failed-320-${theme}.png`), animations: "disabled" });
  });

  test(`320px ${theme}: website viewport controls and download recovery remain readable`, async ({ page, context }, testInfo) => {
    await installOfflineReview(context);
    await page.setViewportSize({ width: 320, height: 844 });
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.addInitScript(value => localStorage.setItem("theme", value), theme);
    const screenshots = websiteScreenshotPaths("https://www.thekarakaltimes.com", "it");
    await page.route("**/website-previews/**", route => route.fulfill({ path: `public${route.request().url().includes("-mobile.png") ? screenshots.mobile : screenshots.desktop}`, contentType: "image/png" }));
    await page.goto("/it/about?project=the-karakal-times");
    const toolbar = page.locator("[data-media-preview] .media-toolbar");
    const viewport = toolbar.locator("[data-media-size]");
    await expect(viewport.getByRole("button")).toHaveCount(2);
    await expect(toolbar.locator(".media-toolbar-navigation")).toHaveCount(0);
    await expect.poll(() => page.locator("[data-media-preview] img").first().evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    const download = toolbar.locator("[data-media-download]");
    const source = await download.getAttribute("data-download-url");
    await page.route(`**${source}`, route => route.fulfill({ status: 503, body: "Synthetic download failure" }));
    await download.click();
    const status = toolbar.getByRole("status");
    await expect(status).toContainText("Download non riuscito.");
    await expect(download).toBeEnabled();
    await toolbar.evaluate(node => node.scrollIntoView({ block: "center", inline: "nearest" }));
    for (const control of [viewport, download, status, status.getByRole("link", { name: "Apri immagine" }), toolbar.locator("[data-media-enlarge]")]) {
      await expect(control).toBeInViewport({ ratio: 0.98 });
      expect(await control.evaluate(node => {
        const bounds = node.getBoundingClientRect();
        const frame = node.closest(".media-toolbar")!.getBoundingClientRect();
        return bounds.left >= frame.left - 1 && bounds.right <= frame.right + 1 && bounds.top >= frame.top - 1 && bounds.bottom <= frame.bottom + 1;
      })).toBe(true);
    }
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`work-media-website-download-failed-320-${theme}.png`), animations: "disabled" });
  });
}
