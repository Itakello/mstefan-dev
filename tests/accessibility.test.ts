import test from "node:test";
import assert from "node:assert/strict";
import AxeBuilder from "@axe-core/playwright";
import type { Page, TestInfo } from "@playwright/test";
import { expectAccessible } from "../e2e/accessibility";

test("accessibility scans reject every violation across light and dark states", async () => {
  const node = {
    target: [".JourneyTree_explore__E1rKx"],
    html: '<button class="JourneyTree_explore__E1rKx">Full journey<!-- --> ↗</button>',
    failureSummary: "Fix any of the following:\n  Element has insufficient color contrast of 3.8 (foreground color: #8f2bf3, background color: #000000, font size: 9.0pt (12px), font weight: normal). Expected contrast ratio of 4.5:1",
  };
  let violations = [{ id: "color-contrast", nodes: [node] }];
  const analyze = AxeBuilder.prototype.analyze;
  AxeBuilder.prototype.analyze = async () => ({ violations } as Awaited<ReturnType<typeof analyze>>);
  let attachments = 0;
  const page = { evaluate: async () => {} } as unknown as Page;
  const info = { attach: async () => { attachments++; } } as unknown as TestInfo;
  try {
    for (const label of ["home-desktop-dark", "contact-desktop-dark", "home-mobile-dark", "contact-mobile-dark", "home-desktop-light"]) {
      await assert.rejects(expectAccessible(page, info, label));
    }
    violations = [{ id: "color-contrast", nodes: [node, { ...node, target: [".another-button"] }] }];
    await assert.rejects(expectAccessible(page, info, "home-desktop-dark"));
    violations = [{ id: "color-contrast", nodes: [{ ...node, failureSummary: node.failureSummary.replace("3.8", "2.5") }] }];
    await assert.rejects(expectAccessible(page, info, "home-desktop-dark"));
    violations = [{ id: "button-name", nodes: [node] }];
    await assert.rejects(expectAccessible(page, info, "contact-mobile-dark"));
    violations = [];
    await expectAccessible(page, info, "home-desktop-dark");
    await expectAccessible(page, info, "home-desktop-light");
    assert.equal(attachments, 10);
  } finally {
    AxeBuilder.prototype.analyze = analyze;
  }
});
