import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { activityView, parseActivityData } from "../lib/activityData";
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
