import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { REC_COMPARISON_URL } from "../components/HighlightingComparison";
import { expectMediaLayout, fixVisualDate } from "./visual-ready";

async function story(page: Page, id: string, theme: string) {
  await page.goto(`/iframe.html?id=${id}&viewMode=story&globals=theme:${theme}`);
  await expect(page.locator("main")).toBeVisible();
  await expect(page.locator("html")).toHaveClass(theme === "dark" ? /dark/ : /^$/);
  await page.evaluate(() => document.fonts.ready);
  if (id === "workshop-header--language-keyboard-focus") {
    const language = page.getByRole("button", { name: "Italiano", exact: true });
    await expect(language).toBeFocused();
    await expect(language).toHaveCSS("outline-style", "solid");
    await expect(language).toHaveCSS("outline-width", "2px");
    await expect(language).toHaveCSS("outline-offset", "2px");
    expect(await language.evaluate(node => node.matches(":focus-visible"))).toBe(true);
    expect(await page.evaluate(() => matchMedia("(forced-colors: active)").matches)).toBe(true);
  }
  if (["selected-paper", "paper-second-page", "enlarged-paper"].some(state => id === `workshop-workexplorer--${state}`)) {
    await expect(page.locator("[data-document-text]")).toContainText(id.endsWith("paper-second-page") ? "Research paper second page" : "Research paper first page");
    await expect(page.locator("[data-document-stage]")).toHaveAttribute("aria-busy", "false");
    const viewer = await page.locator("[data-media-viewer]").boundingBox();
    const stage = await page.locator(".media-stage-window").boundingBox();
    expect(stage!.width).toBeLessThanOrEqual(viewer!.width + 1);
    if (id.endsWith("enlarged-paper")) {
      await expect(page.locator("[data-media-preview]")).toHaveAttribute("data-media-expanded", "true");
      await expect(page.getByRole("button", { name: "Close preview", exact: true })).toBeFocused();
    }
  }

  await expect(page.locator('main [data-media-content][data-loading="true"]:not([hidden])')).toHaveCount(0);
  for (const image of await page.locator("main img:visible").all()) {
    await expect.poll(() => image.evaluate(node => (node as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  }
  for (const svg of await page.locator("main svg:visible").all()) {
    await expect.poll(() => svg.evaluate(node => {
      const box = (node as SVGGraphicsElement).getBBox();
      return box.width > 0 || box.height > 0;
    })).toBe(true);
  }
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
}

for (const theme of ["light", "dark"] as const) {
  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    const size = viewport.width === 390 ? "mobile" : "desktop";
    test(`${size} ${theme} component states and interactions`, async ({ page, context, request }, testInfo) => {
      test.setTimeout(120_000);
      await page.setViewportSize(viewport);
      await fixVisualDate(page);
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      const external: string[] = [];
      const base = new URL(process.env.PLAYWRIGHT_BASE_URL!).origin;
      const failedResources: string[] = [];
      page.on("response", response => {
        if (response.status() >= 400 && new URL(response.url()).origin === base) failedResources.push(`${response.status()} ${new URL(response.url()).pathname}`);
      });
      await context.route("**/*", async route => {
        const url = new URL(route.request().url());
        if (url.origin === base) return route.continue();
        if (url.href === REC_COMPARISON_URL) return route.fulfill({ path: "tests/fixtures/samples/highlighting_modalities_sample.jpg", contentType: "image/jpeg" });
        external.push(url.href);
        return route.abort();
      });
      const response = await request.get("/index.json");
      expect(response.ok()).toBe(true);
      const index = await response.json();
      const ids = Object.keys(index.entries).filter(id => index.entries[id].type === "story").sort();
      expect(ids.length).toBeGreaterThanOrEqual(11);
      for (const id of ids) {
        await page.emulateMedia({ forcedColors: id === "workshop-header--language-keyboard-focus" ? "active" : "none" });
        await story(page, id, theme);
        if (id === "workshop-journeytree--research-junction" || id === "workshop-aboutcontent--masters-results") {
          const logos = page.locator(id.endsWith("masters-results")
            ? '#career-story h2 img[src="/journey/unitn.png"]'
            : 'img[src="/journey/unitn.png"], img[src="/journey/fbk.png"]');
          await expect(logos).toHaveCount(id.endsWith("masters-results") ? 1 : 2);
          for (const logo of await logos.all()) {
            await expect(logo.locator("..")).toHaveCSS("width", "24px");
            const backdrop = await logo.evaluate(img => getComputedStyle(img.parentElement!).backgroundColor);
            expect(backdrop).toBe(theme === "dark" ? "rgb(255, 255, 255)" : "rgba(0, 0, 0, 0)");
          }
        }
        if (id.startsWith("workshop-careergraph--")) {
          const rail = page.getByRole("list", { name: "Calendar years", exact: true });
          await expect(rail.locator("[data-career-today] time")).toHaveText("Today");
          const years = rail.locator("li:not([data-career-today]) time");
          await expect(years).toHaveText(["2026", "2025", "2024", "2023", "2022", "2021", "2020", "2019"]);
          const positions = await years.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect()));
          const stride = positions[1].top - positions[0].top;
          expect(stride).toBeGreaterThan(100);
          expect(positions.slice(1).every((position, index) => Math.abs(position.top - positions[index].top - stride) < 1)).toBe(true);
        }
        if (id === "workshop-aboutcontent--experience-media") {
          await expect(page.getByRole("img", { name: "Experience portrait", exact: true })).toBeVisible();
          await expect(page.locator("[data-document-stage]")).toHaveAttribute("aria-busy", "false");
          await expect(page.locator("[data-document-text]")).toContainText("Research paper first page");
        } else if (id.startsWith("workshop-aboutcontent--")) {
          const results = page.getByRole("link", { name: /Download .* exam results \(PDF\)/ });
          await expect(results).toBeVisible();
          const metadata = page.locator('#career-story').getByText('Student', { exact: true });
          await expect(metadata).toBeVisible();
          await expect(page.locator('#career-story').getByText('Trento', { exact: true })).toBeVisible();
          await expect(page.locator('#career-story').getByText(id.endsWith('masters-results') ? 'Sep 2022 – Jul 2024' : 'Sep 2019 – Jul 2022', { exact: true })).toBeVisible();
          await expect(page.getByRole('link', { name: /Read story|View documents/ })).toHaveCount(0);
          await expect(results).toHaveAttribute("download", `massimo-stefan-${id.endsWith("masters-results") ? "masters" : "bachelors"}-exam-results.pdf`);
          await expect(page.locator("[data-pdf-document]")).toHaveCount(0);
          const document = await request.get((await results.getAttribute("href"))!);
          expect(document.ok()).toBe(true);
          expect(document.headers()["content-type"]).toContain("application/pdf");
        }
        if (id === "workshop-aboutcontent--bachelors-results-without-summary") {
          const photo = page.getByRole("img", { name: "Experience portrait", exact: true });
          await expect(photo).toBeVisible();
          const frame = (await photo.boundingBox())!;
          expect(frame.width).toBeGreaterThan(190);
          expect(frame.height).toBeLessThanOrEqual(24 * 16);
          expect(frame.width / frame.height).toBeCloseTo(1530 / 2054, 2);
          expect(frame.y).toBeGreaterThan((await page.locator("#career-story header").boundingBox())!.y);
        }
        const name = `${id}-${size}-${theme}.png`;
        const capture = id === "workshop-workexplorer--enlarged-paper" ? page : page.locator("main");
        await capture.screenshot({ path: testInfo.outputPath(name), animations: "disabled" });
        if (process.env.WORKSHOP_DELEGATE_INDEXED_COMPARISONS !== "true") {
          await expect.soft(capture).toHaveScreenshot(name, { animations: "disabled", maxDiffPixels: 40 });
        }
        for (const badge of await page.locator(".stack-badge-icon:visible").all()) {
          await expect(badge).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
          await expect(badge.locator("svg")).toBeVisible();
        }
      }

      await story(page, "workshop-iconlink--contact-links", theme);
      const link = page.getByRole("link", { name: "GitHub", exact: true });
      const icon = link.locator("svg");
      await expect(icon).toHaveCSS("color", theme === "dark" ? "rgba(255, 255, 255, 0.65)" : "rgba(0, 0, 0, 0.65)");
      await expect(link).toHaveAttribute("href", "https://github.com/example");
      await expect(link).toHaveAttribute("rel", "noopener noreferrer");
      await link.hover();
      await expect(icon).toHaveCSS("color", theme === "dark" ? "rgb(255, 255, 255)" : "rgb(0, 0, 0)");
      await page.mouse.move(0, 0);
      await page.keyboard.press("Tab");
      await link.focus();
      await expect(link).toBeFocused();
      await expect(icon).toHaveCSS("color", theme === "dark" ? "rgb(255, 255, 255)" : "rgb(0, 0, 0)");

      await story(page, "workshop-workexplorer--categories", theme);
      const categoryColors = new Set<string>();
      for (const [index, category] of ["Website", "App", "Tool", "Research"].entries()) {
        if (size === "mobile") await page.getByRole("combobox").selectOption(`category-${index}`);
        else await page.getByRole("button", { name: `Select ${category} project`, exact: true }).click();
        const badge = page.locator('section[aria-labelledby="selected-work-title"]').getByText(category, { exact: true });
        await expect(badge).toBeVisible();
        const icon = ["globe", "app-window", "wrench", "microscope"][index];
        await expect(badge.locator(`svg.lucide-${icon}[aria-hidden="true"]`)).toBeVisible();
        await expect(badge).toHaveCSS("border-top-width", "1px");
        await expect(badge).toHaveCSS("font-family", await page.locator("main").evaluate(node => getComputedStyle(node).fontFamily));
        const contrast = await badge.evaluate(node => {
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = 1;
          const context = canvas.getContext("2d")!;
          const ancestors: Element[] = [];
          for (let parent: Element | null = node; parent; parent = parent.parentElement) ancestors.unshift(parent);
          for (const ancestor of ancestors) {
            context.fillStyle = getComputedStyle(ancestor).backgroundColor;
            context.fillRect(0, 0, 1, 1);
          }
          const background = context.getImageData(0, 0, 1, 1).data;
          context.fillStyle = getComputedStyle(node).color;
          context.fillRect(0, 0, 1, 1);
          const foreground = context.getImageData(0, 0, 1, 1).data;
          const luminance = (color: Uint8ClampedArray) => [0.2126, 0.7152, 0.0722].reduce((sum, weight, index) => {
            const channel = color[index] / 255;
            return sum + weight * (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
          }, 0);
          const values = [luminance(background), luminance(foreground)];
          return (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05);
        });
        expect(contrast).toBeGreaterThanOrEqual(4.5);
        categoryColors.add(await badge.evaluate(node => getComputedStyle(node).color));
        if (size === "desktop") await expect(page.getByRole("button", { name: `Select ${category} project`, exact: true }).getByText(category, { exact: true })).toHaveCSS("color", await badge.evaluate(node => getComputedStyle(node).color));
      }
      expect(categoryColors.size).toBe(1);

      await story(page, "workshop-workexplorer--populated-selection", theme);
      if (size === "mobile") await page.getByRole("combobox").selectOption("workshop-data-notebook");
      else await page.getByRole("button", { name: /select.*Workshop data notebook/i }).click();
      await expect(page.getByRole("heading", { name: "Workshop data notebook" })).toBeVisible();
      if (size === "mobile") await page.getByRole("combobox").selectOption("workshop-task-board");
      else await page.getByRole("button", { name: /select.*Workshop task board/i }).click();
      await expect(page.getByRole("link", { name: /source/i })).toHaveAttribute("href", "https://github.com/example/workshop-task-board");

      const scroller = page.locator("[data-work-stack]");
      await expect(scroller).toHaveCSS("overflow", "visible");
      await expect.poll(() => scroller.evaluate(node => node.scrollHeight <= node.clientHeight + 1 && node.scrollWidth <= node.clientWidth + 1)).toBe(true);
      await expect(scroller.locator(":scope > ul")).toHaveCSS("flex-wrap", "wrap");
      await expect(scroller).not.toHaveAttribute("tabindex", "0");

      await story(page, "workshop-workexplorer--populated-selection&args=items:dense;stackCatalog:dense", theme);
      for (const [category, count, columns] of [["Frameworks & Runtimes", 5, 2], ["Libraries", 9, 3]] as const) {
        const entries = scroller.locator(`li[aria-label="${category}"] > ul > li`);
        await expect(entries).toHaveCount(count);
        const positions = await entries.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().left));
        expect(new Set(positions).size).toBe(columns);
        for (const x of new Set(positions)) expect(positions.filter(left => left === x).length).toBeLessThanOrEqual(4);
      }
      await expect(scroller.evaluate(node => node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight)).resolves.toBe(true);
      await page.locator("main").screenshot({ path: testInfo.outputPath(`dense-stack-${size}-${theme}.png`), animations: "disabled" });

      await story(page, "workshop-workexplorer--research-media&args=items:comparison", theme);
      const media = page.locator("[data-media-preview]");
      const comparison = media.getByRole("img", { name: /same red bus/ });
      await expect(comparison.locator("figure")).toHaveCount(6);
      const rows = await comparison.locator("figure").evaluateAll(nodes => new Set(nodes.map(node => node.getBoundingClientRect().top)).size);
      expect(rows).toBe(size === "mobile" ? 3 : 2);
      await expectMediaLayout(media, size);
      const directory = `.artifacts/playwright/rec-workshop-states/${size}-${theme}`;
      await mkdir(directory, { recursive: true });
      const inline = `${directory}/inline.png`, expanded = `${directory}/expanded.png`;
      await page.screenshot({ path: inline, fullPage: true, animations: "disabled" });
      await media.locator("[data-media-enlarge]").click();
      await expect(page.locator("dialog:modal figure")).toHaveCount(6);
      await expectMediaLayout(media);
      await page.screenshot({ path: expanded, animations: "disabled" });
      execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-i", inline, "-i", expanded, "-filter_complex", "vstack", "-frames:v", "1", "-threads", "1", testInfo.outputPath(`rec-comparison-workshop-${size}-${theme}.png`)]);
      await page.keyboard.press("Escape");

      await story(page, "workshop-workexplorer--research-media", theme);
      for (const mode of ["Photos", "Paper", "Slides"]) {
        const control = page.getByRole("button", { name: mode === "Photos" ? "Media" : mode, exact: true });
        await control.click();
        await expect(control).toHaveAttribute("aria-pressed", "true");
        if (mode === "Photos") await expect(media.getByRole("img")).toBeVisible();
        if (mode === "Paper") {
          await expect(media.locator("[data-document-text]")).toContainText("Research");
          await expect(media.getByRole("status")).toHaveCount(0);
          await expect(media.getByRole("button", { name: "Zoom in", exact: true })).toBeEnabled();
          if (size === "desktop") {
            await media.locator("[data-preview-stage]").hover();
            await expect(media.locator("[data-media-zoom]")).toHaveCSS("opacity", "1");
            await expect(media.locator("[data-media-download]")).toHaveCSS("opacity", "1");
            await expect(media.getByRole("button", { name: "Next page", exact: true })).toHaveCSS("opacity", "1");
          }
          await expect(media.getByRole("link", { name: "Download PDF" })).toHaveAttribute("href", "/api/documents/file/research.pdf");
        }
        if (mode === "Slides") {
          await expect(media.locator("iframe")).toHaveAttribute("src", "/presentations/physiq/index.html");
          await expect(media.locator(".media-caption")).toContainText("1 / 25");
          await expect(page.frameLocator("[data-powerpoint-preview] iframe").locator("#stage canvas").first()).toBeVisible();
          await expect(page.frameLocator("[data-powerpoint-preview] iframe").locator("#waitingIndicator")).toBeHidden();
          await expect(media.getByRole("link", { name: "Download PowerPoint" })).toHaveAttribute("href", "https://example.com/workshop-slides.pptx");
        }
        await expectMediaLayout(media, size);
        if (mode !== "Photos") {
          const name = `work-media-${mode.toLowerCase()}-${size}-${theme}.png`;
          await expect.soft(page.locator("main")).toHaveScreenshot(name, { animations: "disabled", maxDiffPixels: 40 });
        }
        await media.getByRole("button", { name: "Enlarge preview" }).click();
        await expect.poll(() => media.evaluate(node => node.matches(":modal"))).toBe(true);
        await expect(media.getByRole("button", { name: "Close preview" })).toBeFocused();
        if (mode === "Paper") await expect(media.getByRole("status")).toHaveCount(0);
        await expectMediaLayout(media);
        if (mode === "Slides") {
          await expect.poll(() => page.frameLocator("[data-powerpoint-preview] iframe").locator("#stage").evaluate(node =>
            Math.abs(node.getBoundingClientRect().width - window.innerWidth))).toBeLessThan(2);
        }
        const expandedName = `work-media-${mode.toLowerCase()}-expanded-${size}-${theme}.png`;
        if (size === "mobile") await page.mouse.move(0, 0);
        await expect.soft(page).toHaveScreenshot(expandedName, { animations: "disabled", maxDiffPixels: 40 });
        if (mode === "Slides") await page.frameLocator("[data-powerpoint-preview] iframe").locator("#stage").click();
        await page.keyboard.press("Escape");
        await expect.poll(() => media.evaluate(node => node.matches(":modal"))).toBe(false);
        await expect(media.getByRole("button", { name: "Enlarge preview" })).toBeFocused();
        if (mode === "Slides") {
          await page.frameLocator("[data-powerpoint-preview] iframe").locator("#stage").click();
          await page.keyboard.press("Escape");
          await expect(media).toBeVisible();
        }
      }

      await story(page, "workshop-careergraph--mainline", theme);
      const job = page.locator("button[data-career-job]", { hasText: "Sample Platform Team" }).first();
      await job.focus();
      await job.press("Enter");
      await expect(job).toHaveAttribute("aria-pressed", "true");
      if (size === "desktop") {
        const branch = page.locator('svg[role="group"] [data-career-branch]').last();
        await branch.focus();
        await branch.press("Enter");
        await expect(branch).toHaveAttribute("aria-pressed", "true");
        await expect(page.locator('button[data-career-job][aria-pressed="true"]')).toBeFocused();
      } else {
        await page.locator("button[data-career-main-row]").click();
        await expect(page.locator("button[data-career-main-row]")).toHaveAttribute("aria-pressed", "true");
        await expect(page.locator('[data-career-graph="phone"]')).toBeVisible();
      }
      expect(errors).toEqual([]);
      expect(external).toEqual([]);
      expect(failedResources).toEqual([]);
    });
  }
}

test("PDF remains visible when a taller mobile viewport does not change its rendered size", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await story(page, "workshop-aboutcontent--experience-media", "dark");
  const stage = page.locator("[data-document-stage]");
  const content = stage.locator("[data-media-content]");
  await expect(content).toHaveCSS("opacity", "1");
  await expect(stage.locator("[data-document-text]")).toContainText("Research paper first page");
  const width = await stage.evaluate(node => node.clientWidth);
  await stage.evaluate(node => {
    new MutationObserver(records => {
      if (records.some(record => record.oldValue === "true")) node.setAttribute("data-unexpected-redraw", "true");
    }).observe(node, { attributeFilter: ["aria-busy"], attributeOldValue: true });
  });
  await page.setViewportSize({ width: 390, height: 2144 });
  await page.evaluate(async () => {
    for (let frame = 0; frame < 5; frame++) await new Promise(requestAnimationFrame);
  });
  expect(await stage.evaluate(node => node.clientWidth)).toBe(width);
  await expect(stage).not.toHaveAttribute("data-unexpected-redraw", "true");
  await expect(stage).toHaveAttribute("aria-busy", "false");
  await expect(content).toHaveCSS("opacity", "1");
  await expect(stage.locator("[data-document-text]")).toContainText("Research paper first page");
  await stage.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("pdf-same-size-after-taller-mobile-resize.png"), animations: "disabled" });
});

test("PDF redraw keeps its loading message in the scrolled viewport", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await story(page, "workshop-aboutcontent--experience-media", "light");
  const reader = page.locator("[data-pdf-preview]");
  const host = reader.locator("[data-document-stage]");
  await expect(host).toHaveAttribute("aria-busy", "false");
  for (let step = 0; step < 4; step++) {
    await reader.getByRole("button", { name: "Zoom in", exact: true }).click();
    await expect(host).toHaveAttribute("aria-busy", "false");
  }
  await expect(reader.getByText("200%", { exact: true })).toBeVisible();
  await expect(host).toHaveAccessibleName("Document page");
  await host.focus();
  await expect(host).toBeFocused();
  await host.press("End");
  await expect.poll(() => host.evaluate(node => Math.abs(node.scrollHeight - node.clientHeight - node.scrollTop))).toBeLessThan(1);
  await host.evaluate(node => node.blur());
  const scrollTop = await host.evaluate(node => {
    node.scrollTop = Math.min(node.scrollHeight - node.clientHeight, node.clientHeight * 0.6);
    return node.scrollTop;
  });
  expect(scrollTop).toBeGreaterThan(await host.evaluate(node => node.clientHeight / 2));
  const drawGate = await page.evaluateHandle(() => {
    const original = window.requestAnimationFrame;
    const pending: FrameRequestCallback[] = [];
    window.requestAnimationFrame = callback => { pending.push(callback); return -pending.length; };
    return {
      count: () => pending.length,
      release: () => { window.requestAnimationFrame = original; for (const callback of pending) original.call(window, callback); },
    };
  });
  try {
    await page.setViewportSize({ width: 1280, height: 880 });
    await expect(host).toHaveAttribute("aria-busy", "true");
    await expect.poll(() => drawGate.evaluate(gate => gate.count())).toBeGreaterThan(0);
    await expect(reader.locator("canvas")).toBeHidden();
    await expect(host).toHaveAttribute("tabindex", "0");
    const message = reader.getByRole("status");
    await expect(message).toHaveText("Loading document…");
    const bounds = await host.boundingBox();
    const text = await message.evaluate(node => { const range = document.createRange(); range.selectNodeContents(node); const box = range.getBoundingClientRect(); return { top: box.top, bottom: box.bottom, left: box.left, right: box.right }; });
    expect(text.top).toBeGreaterThanOrEqual(bounds!.y);
    expect(text.bottom).toBeLessThanOrEqual(bounds!.y + bounds!.height);
    expect(text.left).toBeGreaterThanOrEqual(bounds!.x);
    expect(text.right).toBeLessThanOrEqual(bounds!.x + bounds!.width);
    expect(await host.evaluate(node => node.scrollTop)).toBe(scrollTop);
    await reader.screenshot({ path: testInfo.outputPath("scrolled-pdf-redraw-loading.png"), animations: "disabled" });
  } finally {
    await drawGate.evaluate(gate => gate.release());
    await drawGate.dispose();
  }
  await expect(host).toHaveAttribute("aria-busy", "false");
  await expect(reader.getByRole("status")).toHaveCount(0);
  await expect(reader.locator("canvas")).toBeVisible();
  expect(await host.evaluate(node => node.scrollTop)).toBe(scrollTop);
  await page.screenshot({ path: testInfo.outputPath("scrolled-pdf-redraw.png"), fullPage: true });
  await reader.getByRole("button", { name: "Next page", exact: true }).click();
  await expect(reader.locator("[data-document-text]")).toContainText("Research paper second page");
  await expect(host).toHaveAttribute("aria-busy", "false");
});

test("contact form can be filled by keyboard in forced colors", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  await story(page, "workshop-homecontent--contact", "light");
  await page.getByRole("button", { name: "Parliamone" }).focus();
  const email = page.getByLabel("La tua email");
  const message = page.getByLabel("Messaggio", { exact: true });
  const send = page.getByRole("button", { name: "Invia", exact: true });
  for (const control of [page.getByRole("link", { name: /Esplora il mio percorso/ }), email, message, send]) {
    await page.keyboard.press("Tab");
    await expect(control).toBeFocused();
    await expect(control).toHaveCSS("outline-style", "solid");
  }
});

test("long gallery captions leave the whole counter visible", async ({ page }) => {
  await story(page, "workshop-workexplorer--research-media", "dark");
  const caption = page.locator(".gallery-caption");
  await caption.locator(".gallery-label").evaluate(node => {
    node.textContent = "One résumé, three applications · Microsoft, Amazon and Audible ".repeat(3);
  });
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const dimensions = await caption.evaluate(node => {
      const [label, counter] = node.children;
      const line = parseFloat(getComputedStyle(label).lineHeight);
      return {
        labelLines: Math.round(label.clientHeight / line),
        counterLines: Math.round(counter.clientHeight / line),
        fits: node.scrollWidth <= node.clientWidth,
      };
    });
    expect(dimensions).toEqual({ labelLines: width === 1280 ? 1 : 2, counterLines: 1, fits: true });
  }
});

for (const { size, theme, forcedColors, viewport } of [
  { size: "desktop", theme: "light", forcedColors: "none", viewport: { width: 1280, height: 900 } },
  { size: "desktop", theme: "dark", forcedColors: "none", viewport: { width: 1280, height: 900 } },
  { size: "mobile", theme: "light", forcedColors: "none", viewport: { width: 390, height: 844 } },
  { size: "mobile", theme: "dark", forcedColors: "none", viewport: { width: 390, height: 844 } },
  { size: "desktop", theme: "light", forcedColors: "active", viewport: { width: 1280, height: 900 } },
] as const) {
  const modeName = forcedColors === "active" ? "desktop-forced-colors" : `${size}-${theme}`;
  test(`${modeName}: switching media holds the preview height while loading and reveals the new content`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: "no-preference", forcedColors });
    const media = page.locator("[data-media-preview]");
    const stage = media.locator(".media-stage-window");
    let releaseImage!: () => void;
    const imageGate = new Promise<void>(resolve => { releaseImage = resolve; });
    await page.route(/physiq-puzzles(?:-[^/]+)?\.png(?:\?.*)?$/, async route => { await imageGate; await route.continue(); }, { times: 1 });
    try {
      await page.goto(`/iframe.html?id=workshop-workexplorer--research-media&viewMode=story&globals=theme:${theme}`, { waitUntil: "domcontentloaded" });
      await expect(media.getByRole("status")).toHaveText("Loading preview…");
      await expect(media.locator('[data-media-content][data-loading="true"]')).toBeHidden();
      await media.screenshot({ path: testInfo.outputPath(`work-media-image-loading-${modeName}.png`), animations: "disabled" });
    } finally {
      releaseImage();
    }
    await expect(media.getByRole("status")).toHaveCount(0);
    await expect(media.getByRole("img")).toBeVisible();
    await expectMediaLayout(media, size);

    for (const [mode, resource, label] of [
      ["Paper", "**/api/documents/file/research.pdf", "Loading document…"],
      ["Slides", "**/presentations/physiq/assets/*/*.json", "Loading presentation…"],
    ] as const) {
      await expect.poll(() => stage.evaluate(node => {
        const frame = node.querySelector('[data-preview-stage]')!;
        return Math.abs(node.getBoundingClientRect().height - frame.getBoundingClientRect().height);
      })).toBeLessThan(2);
      const initialHeight = await stage.evaluate(node => node.getBoundingClientRect().height);
      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      let intercepted = false;
      await page.route(resource, async route => {
        const response = await route.fetch();
        intercepted = true;
        await gate;
        await route.fulfill({ response });
      }, { times: 1 });
      try {
        await page.getByRole("button", { name: mode, exact: true }).click();
        await expect.poll(() => intercepted).toBe(true);
        if (mode === "Slides") {
          await expect.poll(() => media.locator("iframe").evaluate(node => {
            const frame = node as HTMLIFrameElement;
            const waiting = frame.contentDocument?.querySelector<HTMLElement>("#waitingIndicator");
            return frame.contentDocument?.readyState === "complete" && waiting?.style.display === "block";
          })).toBe(true);
        }
        await expect(media.getByRole("status")).toHaveText(label);
        await expect(media.locator('[data-media-content][data-loading="true"]')).toBeHidden();
        await expect.poll(async () => Math.abs(await stage.evaluate(node => node.getBoundingClientRect().height) - initialHeight)).toBeLessThan(2);
        await media.screenshot({ path: testInfo.outputPath(`work-media-${mode.toLowerCase()}-loading-${modeName}.png`), animations: "disabled" });
      } finally {
        release();
      }
      await expect(media.getByRole("status")).toHaveCount(0);
      await expect(media.locator('[data-media-content][data-loading="false"]')).toBeVisible();
      await expectMediaLayout(media, size);
      await expect.poll(async () => Math.abs(await stage.evaluate(node => node.getBoundingClientRect().height) - initialHeight)).toBeGreaterThan(5);
      if (mode === "Paper") {
        const documentPage = media.getByRole("region", { name: "Document page" });
        await documentPage.focus();
        await documentPage.press("Home");
        await expect.poll(() => documentPage.evaluate(node => node.matches(":focus-visible"))).toBe(true);
        await media.screenshot({ path: testInfo.outputPath(`work-media-paper-viewport-focus-${modeName}.png`), animations: "disabled" });
      }
    }
  });
}
