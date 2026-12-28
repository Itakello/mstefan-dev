import { expect, test } from "@playwright/test";
import { installOfflineReview } from "./offline-review";

type ReviewWindow = Window & { languageAnimations?: Animation[] };

for (const width of [1280, 390]) {
  for (const mode of ["light", "dark", "forced", "reduced"]) {
    test(`${width}px language transition in ${mode} mode`, async ({ page, context }, testInfo) => {
      await installOfflineReview(context);
      await page.setViewportSize({ width, height: width === 390 ? 340 : 224 });
      await page.emulateMedia({
        colorScheme: mode === "dark" ? "dark" : "light",
        forcedColors: mode === "forced" ? "active" : "none",
        reducedMotion: mode === "reduced" ? "reduce" : "no-preference",
      });
      await page.addInitScript(() => {
        window.addEventListener("pagereveal", async ({ viewTransition }) => {
          if (viewTransition) await viewTransition.ready;
          const animations = document.getAnimations().filter(animation =>
            (animation.effect as KeyframeEffect)?.pseudoElement?.startsWith("::view-transition"),
          );
          for (const animation of animations) animation.pause();
          (window as ReviewWindow).languageAnimations = animations;
        });
      });

      const path = "/about?project=mstefan-dev";
      await page.goto(`/it${path}`);
      for (const locale of ["en", "it"]) {
        const capture = (ms: number) => page.screenshot({
          path: testInfo.outputPath(`language-transition-${width}-${mode}-to-${locale}-${String(ms).padStart(3, "0")}.png`),
        });
        if (width === 390) await page.getByRole("button", { name: /Apri navigazione|Open navigation/ }).click();
        const language = page.getByRole("button", { name: locale === "en" ? "English" : "Italiano", exact: true });
        await expect(language).toBeVisible();
        await capture(0);
        await language.click();
        await expect(page).toHaveURL(`/${locale}${path}`);
        const root = page.locator("html");
        await expect(root).toHaveAttribute("lang", locale);
        const names = () => page.evaluate(() => (window as ReviewWindow).languageAnimations
          ?.filter(a => a instanceof CSSAnimation).map(a => a.animationName));
        if (mode === "reduced") {
          await expect.poll(names).toEqual([]);
        } else {
          await expect.poll(names).toContain(width === 390 ? "flag-spin" : "flag-reveal");
          for (const ms of [90, 140, 210, 280, null]) {
            await page.evaluate(time => {
              for (const animation of (window as ReviewWindow).languageAnimations!) {
                if (time === null) animation.finish();
                else animation.currentTime = time;
              }
            }, ms);
            if (ms !== null) await capture(ms);
          }
        }
        await expect(page.locator("#selected-work-title")).toHaveText("mstefan.dev");
        await capture(400);
      }
    });
  }
}
