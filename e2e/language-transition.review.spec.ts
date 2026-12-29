import { expect, test } from "@playwright/test";
import { installOfflineReview } from "./offline-review";

type ReviewWindow = Window & { languageAnimations?: Animation[] };

function pauseTransition() {
  function pause() {
    const animations = document.getAnimations().filter(animation =>
      animation.id === "translation" || (animation instanceof CSSAnimation && animation.animationName.startsWith("flag-")),
    );
    for (const animation of animations) animation.pause();
    (window as ReviewWindow).languageAnimations = animations;
    if (!animations.some(a => a instanceof CSSAnimation)) requestAnimationFrame(pause);
  }
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) pause();
}

function seekTransition(time: number | null) {
  for (const animation of (window as ReviewWindow).languageAnimations!) {
    if (time === null) animation.finish();
    else animation.currentTime = time;
  }
}

for (const width of [1280, 390]) {
  for (const mode of ["light", "dark", "forced", "reduced"]) {
    test(`${width}px language transition in ${mode} mode`, async ({ page, context }, testInfo) => {
      await installOfflineReview(context);
      await page.setViewportSize({ width, height: 340 });
      await page.emulateMedia({
        colorScheme: mode === "dark" ? "dark" : "light",
        forcedColors: mode === "forced" ? "active" : "none",
        reducedMotion: mode === "reduced" ? "reduce" : "no-preference",
      });
      const path = "/about?project=mstefan-dev";
      await page.goto(`/it${path}`);
      await expect(page.locator("#selected-work-title")).toHaveText("mstefan.dev");
      await expect.poll(() => page.evaluate(() => document.getAnimations().some(animation =>
        animation instanceof CSSAnimation && /showLabel|reveal-story/.test(animation.animationName),
      ))).toBe(false);
      for (const locale of ["en", "it"]) {
        const capture = (ms: number) => page.screenshot({
          path: testInfo.outputPath(`language-transition-${width}-${mode}-to-${locale}-${String(ms).padStart(3, "0")}.png`),
        });
        if (width === 390) await page.getByRole("button", { name: /Apri navigazione|Open navigation/ }).click();
        const language = page.getByRole("button", { name: locale === "en" ? "English" : "Italiano", exact: true });
        await expect(language).toBeVisible();
        if (width === 390) await expect(page.locator("header .lucide-x")).toHaveCSS("opacity", "1");
        await capture(0);
        const original = await page.evaluateHandle(() => document);
        await page.evaluate(pauseTransition);
        await language.press("Enter");
        await expect(page).toHaveURL(`/${locale}${path}`);
        const root = page.locator("html");
        await expect.poll(() => root.evaluate(el => el.classList.contains("dark"))).toBe(mode === "dark");
        await expect(root).toHaveAttribute("lang", locale);
        expect(await original.evaluate(previous => previous === document)).toBe(true);
        const names = () => page.evaluate(() => document.getAnimations().map(a =>
          a instanceof CSSAnimation ? a.animationName : a.id).filter(Boolean));
        if (mode === "reduced") {
          expect(await names()).not.toContain("translation");
          expect(await names()).not.toContain("flag-reveal");
        } else {
          await expect.poll(names).toEqual(expect.arrayContaining(["flag-turn", "flag-reveal"]));
          expect(await names()).not.toEqual(expect.arrayContaining([expect.stringMatching(/showLabel|reveal-story/)]));
          if (mode === "forced") {
            expect(await names()).not.toContain("translation");
            expect(await page.evaluate(() => CSS.highlights.has("translation"))).toBe(false);
          } else {
            expect(await names()).toContain("translation");
            const faded = await page.evaluate(() => Array.from(CSS.highlights.get("translation")!, range => range.toString()));
            expect(faded).toContain(locale === "it" ? "Percorso" : "Journey");
            const outgoing = page.locator(".translation-outgoing");
            await expect(outgoing).toContainText(locale === "it" ? "Journey" : "Percorso");
            if (width === 1280) await expect(outgoing).not.toContainText(locale === "it" ? "Italiano" : "English");
            await expect(outgoing).not.toContainText("Massimo Stefan");
            await expect(outgoing).not.toContainText("mstefan.dev");
            expect(faded).not.toContain("Massimo Stefan");
            expect(faded).not.toContain("mstefan.dev");
          }
          for (const ms of [90, 160, 210, 280, null]) {
            await page.evaluate(seekTransition, ms);
            if (ms === 90 && mode !== "forced") {
              const opacity = await page.locator(".translation-outgoing span").first().evaluate(el => Number(getComputedStyle(el).opacity));
              expect(opacity).toBeGreaterThan(0.5);
              expect(opacity).toBeLessThan(1);
            }
            if (ms === 160 && mode !== "forced") {
              await expect(page.locator(".translation-outgoing span").first()).toHaveCSS("opacity", "0.01");
              await expect(root).toHaveCSS("--translation-in", "1%");
            }
            if (ms === 280 && mode !== "forced") {
              const outgoing = page.locator(".translation-outgoing span").first();
              expect(await outgoing.evaluate(el => Number(getComputedStyle(el).opacity))).toBeLessThan(0.001);
              if (width === 390) {
                const menu = page.locator("#site-navigation");
                expect(await menu.evaluate(el => Number(getComputedStyle(el).opacity))).toBeLessThan(0.2);
              }
            }
            if (ms !== null) await capture(ms);
          }
        }
        await expect(page.locator("#selected-work-title")).toHaveText("mstefan.dev");
        await expect(page.locator("header[data-translating]")).toHaveCount(0);
        if (width === 390) await expect(page.locator("header .lucide-menu")).toHaveCSS("opacity", "1");
        const focus = width === 390 ? 'header [aria-controls="site-navigation"]' : "header button[lang]";
        await expect(page.locator(focus + ":focus-visible")).toHaveCount(1);
        await expect(page.locator(".translation-outgoing")).toHaveCount(0);
        await capture(400);
        await page.keyboard.press("Tab");
        await expect(page.locator(width === 390 ? "main h1 button:focus-visible" : "header button[aria-pressed]:focus-visible")).toHaveCount(1);
        await capture(500);
      }
    });
  }
}

for (const width of [1280, 390]) {
  for (const mode of ["light", "dark"] as const) {
    test(`${width}px ${mode} wrapped Home and scrolled Journey translations`, async ({ page, context }, testInfo) => {
      await installOfflineReview(context);
      await page.setViewportSize({ width, height: 640 });
      await page.emulateMedia({ colorScheme: mode, reducedMotion: "no-preference" });
      const logo = page.locator(".site-header img:visible");
      async function clickButton(name: string) {
        const button = page.getByRole("button", { name, exact: true });
        await expect(button).toBeInViewport();
        const box = (await button.boundingBox())!;
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      }
      for (const path of ["", "/about"]) {
        await page.goto(`/it${path}`);
        await expect(page.locator("header [aria-controls=site-navigation]")).toBeEnabled();
        const offset = path ? await page.locator("#career-story figure + p").evaluate((paragraph, mobile) => {
          const panel = mobile ? document.scrollingElement! : document.getElementById("journey-detail")!;
          const boundary = mobile ? 56 : panel.getBoundingClientRect().top;
          panel.scrollTop = paragraph.getBoundingClientRect().top - boundary + 10;
          return panel.scrollTop;
        }, width === 390) : 0;
        if (path) await expect(logo).not.toHaveCSS("rotate", "0deg");
        for (const locale of ["en", "it"]) {
          const capture = (frame: string) => page.screenshot({
            clip: { x: 0, y: 0, width, height: 396 },
            path: testInfo.outputPath(`language-wrapped-${width}-${mode}-to-${locale}-${path ? "journey" : "home"}-${frame}.png`),
          });
          const position = await logo.boundingBox();
          const moving = page.locator('[aria-controls="home-contact"], [aria-controls="home-contact"] + a, .home-layout > section, [data-translation-anchor]');
          const positions = () => moving.evaluateAll(elements => elements.map(el => {
            const { x, y, width } = el.getBoundingClientRect();
            return el.tagName === "BUTTON" ? [x, y, width] : [x, y];
          }));
          const start = await positions();
          await capture("000");
          if (width === 390) await clickButton(locale === "en" ? "Apri navigazione" : "Open navigation");
          await page.evaluate(pauseTransition);
          await clickButton(locale === "en" ? "English" : "Italiano");
          await expect(page).toHaveURL(`/${locale}${path}`);
          await page.waitForFunction(() => (window as ReviewWindow).languageAnimations?.some(a => a instanceof CSSAnimation));
          await page.evaluate(seekTransition, 0);
          const first = await positions();
          await page.evaluate(seekTransition, 160);
          const middle = await positions();
          await capture("160");
          await page.evaluate(seekTransition, null);
          await expect(page.locator("header[data-translating]")).toHaveCount(0);
          const end = await positions();
          start.forEach((values, i) => values.forEach((value, j) => {
            expect(first[i][j]).toBeCloseTo(value, 0);
            expect(middle[i][j]).toBeCloseTo((value + end[i][j]) / 2, 0);
          }));
          if (path) await expect(logo).not.toHaveCSS("rotate", "0deg");
          expect(await logo.boundingBox()).toEqual(position);
          if (path) expect(await page.evaluate(() => window.scrollY || document.getElementById("journey-detail")?.scrollTop)).toBe(offset);
          if (width === 390) await expect(page.locator(".site-header .lucide-menu")).toHaveCSS("opacity", "1");
          await capture("500");
        }
      }
    });
  }
}

test("closing the mobile menu during the flip does not replay it on reopen", async ({ page, context }) => {
  await installOfflineReview(context);
  await page.setViewportSize({ width: 390, height: 640 });
  await page.goto("/it/about");
  await page.getByRole("button", { name: "Apri navigazione" }).click();
  await page.evaluate(() => document.addEventListener("animationstart", event => {
    if (event.animationName === "flag-reveal") {
      for (const animation of (event.target as Element).getAnimations()) animation.pause();
    }
  }));
  await page.getByRole("button", { name: "English" }).click();
  await page.getByRole("button", { name: "Close navigation" }).click();
  await expect(page.locator("header[data-translating]")).toHaveCount(0);
  await page.getByRole("button", { name: "Open navigation" }).click();
  await expect(page.getByRole("button", { name: "Italiano", exact: true })).toBeVisible();
  await expect(page.locator(".language-flag svg:last-child")).toHaveCSS("animation-name", "none");
});

for (const width of [1280, 390]) {
  for (const mode of ["light", "dark"] as const) {
    test(`${width}px ${mode} Home metrics and Activity disclosure during a language switch`, async ({ page, context }, testInfo) => {
      await installOfflineReview(context);
      await page.setViewportSize({ width, height: width === 390 ? 1100 : 680 });
      await page.emulateMedia({ colorScheme: mode, reducedMotion: "no-preference" });
      for (const state of ["home", "closed", "expanded"]) {
        const path = state === "home" ? "" : "/activity";
        const from = state === "expanded" ? "en" : "it";
        const to = from === "it" ? "en" : "it";
        await page.goto(`/${from}${path}`);
        await expect(page.locator("header [aria-controls=site-navigation]")).toBeEnabled();
        const anchor = path ? page.locator("details summary") : page.locator("#activity-summary-heading");
        await expect(anchor).toBeVisible();
        if (state === "expanded") await anchor.click();
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        await page.evaluate(() => document.fonts.ready);
        const capture = (frame: string) => page.screenshot({
          path: testInfo.outputPath(`language-wrapped-${width}-${mode}-to-${to}-lower-${state}-${frame}.png`),
        });
        const date = page.locator("time[data-translation-anchor]");
        const start = path ? null : await date.boundingBox();
        await capture("000");
        if (width === 390) {
          const menu = (await page.locator("button[aria-controls=site-navigation]").boundingBox())!;
          await page.mouse.click(menu.x + menu.width / 2, menu.y + menu.height / 2);
        }
        const button = (await page.getByRole("button", { name: to === "en" ? "English" : "Italiano", exact: true }).boundingBox())!;
        await page.evaluate(pauseTransition);
        await page.mouse.click(button.x + button.width / 2, button.y + button.height / 2);
        await expect(page).toHaveURL(`/${to}${path}`);
        await page.waitForFunction(() => (window as ReviewWindow).languageAnimations?.some(a => a instanceof CSSAnimation));
        const outgoing = page.locator(".translation-outgoing");
        if (path) {
          await expect(page.locator("details")).toHaveJSProperty("open", state === "expanded");
          if (state === "closed") {
            await expect(outgoing).toContainText("Fonti, copertura e aggiornamenti giornalieri");
            await expect(outgoing).not.toContainText("I conteggi GitHub");
            await expect(outgoing).not.toContainText("Le metriche di produzione");
          }
        } else {
          const values = page.locator("section[aria-labelledby=activity-summary-heading] h3 + p");
          const size = await values.nth(1).evaluate(el => getComputedStyle(el).fontSize);
          for (const metric of ["7,8 mila", "10 Mln"]) {
            await expect(outgoing.getByText(metric, { exact: true }).first()).toHaveCSS("font-size", size);
          }
        }
        await page.evaluate(seekTransition, 90);
        await capture("090");
        await page.evaluate(seekTransition, 160);
        const middle = path ? null : await date.boundingBox();
        await capture("160");
        await page.evaluate(seekTransition, null);
        await expect(outgoing).toHaveCount(0);
        await expect(page.locator("header[data-translating]")).toHaveCount(0);
        if (!path) {
          const end = (await date.boundingBox())!;
          expect(middle!.x).toBeCloseTo((start!.x + end.x) / 2, 0);
        }
        await capture("500");
      }
    });
  }
}

test("locale history preserves the selected dark theme", async ({ page, context }) => {
  await installOfflineReview(context);
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/it/about");
  await page.getByRole("button", { name: "Cambia tema" }).click();
  await page.getByRole("button", { name: "English", exact: true }).click();
  await expect(page).toHaveURL("/en/about");
  await page.goBack();
  await expect(page).toHaveURL("/it/about");
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await page.goForward();
  await expect(page).toHaveURL("/en/about");
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
});

test("outgoing text respects a scrolled panel and partial lines", async ({ page, context }) => {
  await installOfflineReview(context);
  await page.goto("/it/about");
  await page.evaluate(() => {
    const panel = document.createElement("div");
    panel.style.cssText = "position:fixed;top:200px;left:100px;height:60px;overflow:auto;font:20px/30px sans-serif";
    for (const text of ["Hidden above", "Partial top", "Middle row", "Partial bottom", "Hidden below"]) {
      const row = document.createElement("div");
      row.textContent = text;
      panel.append(row);
    }
    document.querySelector("main")!.prepend(panel);
    panel.scrollTop = 45;
    document.addEventListener("animationstart", event => {
      if (event.animationName === "flag-reveal") {
        document.getAnimations().find(a => a.id === "translation")?.pause();
      }
    });
  });
  await page.getByRole("button", { name: "English", exact: true }).click();
  const outgoing = page.locator(".translation-outgoing");
  await expect(outgoing).toContainText("Middle row");
  await expect(outgoing).not.toContainText("Hidden above");
  await expect(outgoing).not.toContainText("Hidden below");
  for (const line of ["Partial top", "Partial bottom"]) {
    await expect(outgoing.getByText(line)).toHaveCSS("clip-path", /^inset/);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(outgoing).toHaveCount(0);
  expect(await page.evaluate(() => CSS.highlights.has("translation"))).toBe(false);
});
