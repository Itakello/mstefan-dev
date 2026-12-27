import { strict as assert } from "node:assert";
import { test } from "node:test";
import { filterState, matchesJourneyFilters, readJourneyFilters, toggleJourneyFilter, writeJourneyFilters } from "../lib/journeyFilters";

const experience = { key: "experience", types: ["work", "education", "research"].map(value => ({ value })) };
const projects = { key: "work", types: ["website", "app", "tool", "research"].map(value => ({ value })) };
const groups = [experience, projects];

test("group toggles include every child, allow exclusions and reset when both groups are complete", () => {
  const full = toggleJourneyFilter(groups, [], experience);
  for (const type of experience.types) assert.equal(filterState(full, experience, type.value), true);
  const partial = toggleJourneyFilter(groups, full, experience, "education");
  assert.deepEqual(partial, ["experience:work", "experience:research"]);
  assert.equal(filterState(partial, experience), "mixed");
  assert.equal(filterState(partial, experience, "education"), false);
  assert.deepEqual(toggleJourneyFilter(groups, partial, experience), full);
  assert.deepEqual(toggleJourneyFilter(groups, full, projects), []);
  assert.deepEqual(toggleJourneyFilter(groups, full, experience), []);
  assert.equal(matchesJourneyFilters(full, { job: {} }), true);
  assert.equal(matchesJourneyFilters(partial, { job: {} }), false);
});

test("links preserve the open story and round-trip single, multiple and cross-group choices", () => {
  const params = new URLSearchParams("project=example&show=work&type=website");
  const website = readJourneyFilters(params, groups);
  const combined = toggleJourneyFilter(groups, website, projects, "app");
  assert.deepEqual(combined, ["work:website", "work:app"]);
  const mixed = toggleJourneyFilter(groups, combined, experience, "research");
  for (const selection of [mixed, combined, website, ["experience"], []]) {
    writeJourneyFilters(params, selection);
    assert.deepEqual(readJourneyFilters(params, groups), selection);
    assert.equal(params.get("project"), "example");
  }
  assert.equal(params.toString(), "project=example");
  assert.deepEqual(readJourneyFilters(new URLSearchParams("show=work&show=work&show=private"), groups), ["work"]);
  assert.deepEqual(readJourneyFilters(new URLSearchParams("show=work&type=invalid"), groups), ["work"]);
});

test("research placements and projects share one row when either or both match", () => {
  const rows = [
    { job: { branchName: "research/lab" }, project: { type: "Research" } },
    { project: { type: "Research" } },
    { project: { type: "App" } },
  ];
  const matching = (filters: string[]) => rows.filter(row => matchesJourneyFilters(filters, row));
  assert.deepEqual(matching(["experience:research"]), [rows[0]]);
  assert.deepEqual(matching(["experience:research", "work:research"]), rows.slice(0, 2));
  assert.deepEqual(matching(["experience:research", "work:app"]), [rows[0], rows[2]]);
});
