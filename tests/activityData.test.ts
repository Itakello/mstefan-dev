import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { activityView, activityYears, parseActivityData } from "../lib/activityData";
import { formatActivityNumber } from "../lib/activityFormat";

const fixture = () => JSON.parse(readFileSync(new URL("./fixtures/activity.json", import.meta.url), "utf8"));

test("activity preserves historical years, gaps and classified incident evidence", () => {
  const data = parseActivityData(fixture());
  assert.equal(data.engineering[0].month, "2025-12");
  assert.equal(data.agents[0].claudeTokens, null);
  assert.equal(data.recentCodex?.daily?.[1].tokens, null);
  assert.equal(data.services.website.daily[0].changeFailureRate, null);
  assert.equal(data.services.website.daily[0].classifiedChangeFailureRate, 0);
  assert.equal(data.services.website.daily[1].classifiedChangeFailureRate, .5);
  assert.equal(data.services.notion.daily[0].changeFailureRate, .25);
  assert.equal(data.services.notion.daily[0].recoveries, 1);
});

test("the activity year selector includes production-only years from both services", () => {
  const data = activityView(parseActivityData(fixture()));
  data.engineering = data.engineering.filter(row => row.month.startsWith("2025"));
  data.agents = data.agents.filter(row => row.month.startsWith("2025"));
  data.services.website.providerMonths = [{ month: "2023-12", ready: 1, failed: 0, canceled: 0 }];
  data.services.website.daily = [{ ...data.services.website.daily[0], date: "2024-12-31" }];
  data.services.notion.providerMonths = [{ month: "2022-12", ready: 1, failed: 0, canceled: 0 }];
  data.services.notion.daily = [{ ...data.services.notion.daily[0], date: "2026-12-22" }];
  assert.deepEqual(activityYears(data), ["2022", "2023", "2024", "2025", "2026"]);
});

test("activity projects public aggregates without leaking provider fields", () => {
  const data = fixture();
  data.envVars = { token: "synthetic-private-value" };
  data.engineering[0].repository = "private-repository";
  data.services.website.daily[0].envVars = data.envVars;
  const output = JSON.stringify(parseActivityData(data));
  assert.equal(output.includes("synthetic-private-value"), false);
  assert.equal(output.includes("private-repository"), false);
  const visible = JSON.stringify(activityView(parseActivityData(data)));
  for (const excluded of ["claudeTokens", "claudeSessions", "model", "leadTimeSeconds", "changes"]) {
    assert.equal(visible.includes(`\"${excluded}\":`), false);
  }
});

test("activity rejects invalid counts, missing fields, periods and coverage", () => {
  const mutations = [
    (data: any) => { delete data.engineering[0].merged; },
    (data: any) => { data.engineering[0].merged = -1; },
    (data: any) => { data.agents[0].codexTokens = Number.MAX_SAFE_INTEGER + 1; },
    (data: any) => { data.engineering[0].month = "2026-13"; },
    (data: any) => { data.engineering.push(data.engineering[0]); },
    (data: any) => { data.through = "2026-02-30"; },
    (data: any) => { data.services.website.daily[0].date = "2027-01-01"; },
    (data: any) => { data.engineering.at(-1).month = "2027-01"; },
    (data: any) => { data.services.website.daily[0].changeFailureRate = 0; },
    (data: any) => { data.services.notion.daily[0].changeFailureRate = 1.1; },
    (data: any) => { data.services.website.daily[0].classified = 0; },
    (data: any) => { data.services.website.daily[0].classifiedChangeFailureRate = 2; },
    (data: any) => { data.services.notion.daily[0].classifiedChangeFailureRate = .5; },
    (data: any) => { data.services.notion.daily[0].recoveries = 5; },
  ];
  for (const mutate of mutations) {
    const data = fixture();
    mutate(data);
    assert.throws(() => parseActivityData(data));
  }
});
test("activity number formatting uses consistent English and Italian compact units", () => {
  assert.equal(formatActivityNumber(123456, "en"), "123.5K");
  assert.equal(formatActivityNumber(123456, "it"), "123,5 mila");
  assert.equal(formatActivityNumber(62345678901, "it"), "62,3 Mld");
  assert.equal(formatActivityNumber(0.0333, "it", false, 2), "0,03");
  assert.equal(formatActivityNumber(456789, "it", false), "456.789");
});

test("offline previews retain only the public Activity projection", () => {
  const data = fixture();
  Object.assign(data.agents[0], { model: "private", claudeTokens: 111, claudeSessions: 42 });
  Object.assign(data.services.website.daily[0], { changes: 23, leadTimeSeconds: 120, internal: "private" });
  const output = execFileSync(process.execPath, ["--import", "tsx", "scripts/pr-preview/public-activity.mjs"], {
    input: JSON.stringify(data), encoding: "utf8",
  });
  assert.ok(!output.includes("private"));
  const preview = JSON.parse(output);
  assert.equal(preview.agents[0].claudeTokens, null);
  assert.equal(preview.agents[0].claudeSessions, null);
  assert.equal(preview.services.website.daily[0].changes, null);
  assert.equal(preview.services.website.daily[0].leadTimeSeconds, null);
  assert.deepEqual(activityView(parseActivityData(preview)), activityView(parseActivityData(data)));
});
