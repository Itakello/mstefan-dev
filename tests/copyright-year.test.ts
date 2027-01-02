import assert from "node:assert/strict";
import test from "node:test";
import { copyrightYear } from "../lib/copyright-year";

test("only private visual fixtures pin the footer year across New Year", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2031-01-02T12:00:00Z") });
  const fixture = { NODE_ENV: "production", VISUAL_REVIEW_TIME: "2026-10-10T12:00:00Z" } as const;
  assert.equal(copyrightYear({ ...fixture, SITE_DEPLOYMENT: "private" }), 2026);
  assert.equal(copyrightYear(fixture), 2031);
  assert.equal(copyrightYear({ NODE_ENV: "production", SITE_DEPLOYMENT: "private" }), 2031);
});
