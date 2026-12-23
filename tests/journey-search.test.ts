import { strict as assert } from "node:assert";
import { test } from "node:test";
import { matchesJourneySearch } from "../lib/journeySearch";

test("search matches title, content, and metadata", () => {
  assert.ok(matchesJourneySearch("PhysIQ", ["PhysIQ", "Built a simulator in Python."]));
  assert.ok(matchesJourneySearch("Python", ["PhysIQ", "Built a simulator in Python."]));
  assert.equal(matchesJourneySearch("unmatched", ["PhysIQ", "Python"]), false);
});

test("search supports partial, accent-insensitive and multi-field queries", () => {
  assert.ok(matchesJourneySearch("universita py", ["Università di Trento", "Python"]));
  assert.equal(matchesJourneySearch("universita rust", ["Università di Trento", "Python"]), false);
  assert.ok(matchesJourneySearch("  ", ["PhysIQ"]));
});
