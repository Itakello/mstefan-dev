import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, type TestInfo } from "@playwright/test";

export async function expectAccessible(page: Page, testInfo: TestInfo, label: string) {
  await page.evaluate(async () => {
    const animations = document.getAnimations().filter(animation => animation.playState === "running" && Number.isFinite(animation.effect?.getComputedTiming().endTime));
    await Promise.all(animations.map(animation => animation.finished.catch(() => {})));
  });
  const scan = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]);
  const results = await scan.analyze();
  await testInfo.attach(`accessibility-${label}`, {
    body: JSON.stringify(results, null, 2),
    contentType: "application/json",
  });
  const findings = results.violations.flatMap(violation => violation.nodes.map(node => ({
    rule: violation.id,
    target: node.target,
    html: node.html,
    failure: node.failureSummary,
  })));
  // Existing Full journey contrast debt is restricted to these four rendered states.
  const knownContrast = ["home-desktop-dark", "contact-desktop-dark", "home-mobile-dark", "contact-mobile-dark"].includes(label)
    ? [{
      rule: "color-contrast",
      target: [".JourneyTree_explore__E1rKx"],
      html: '<button class="JourneyTree_explore__E1rKx">Full journey<!-- --> ↗</button>',
      failure: "Fix any of the following:\n  Element has insufficient color contrast of 3.8 (foreground color: #8f2bf3, background color: #000000, font size: 9.0pt (12px), font weight: normal). Expected contrast ratio of 4.5:1",
    }]
    : [];
  expect(findings, `Accessibility violations in ${label}`).toEqual(knownContrast);
}
