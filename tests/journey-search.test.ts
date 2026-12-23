import { strict as assert } from "node:assert";
import { test } from "node:test";
import { journeySearchMatch } from "../lib/journeySearch";

test("search matches title, content, and metadata with title matches first", () => {
  const exact = journeySearchMatch("Python", ["Python"], []);
  const title = journeySearchMatch("Python", ["Learning Python"], []);
  const content = journeySearchMatch("Python", ["PhysIQ"], ["Built a simulator in Python."]);
  assert.ok(exact && title && content && exact.score > title.score && title.score > content.score);
  assert.match(content.excerpt!, /Python/);
  assert.equal(journeySearchMatch("unmatched", ["PhysIQ"], ["Python"]), null);
});

test("search supports partial, accent-insensitive and multi-field queries", () => {
  assert.ok(journeySearchMatch("universita py", ["Università di Trento"], ["Python"]));
  assert.equal(journeySearchMatch("universita rust", ["Università di Trento"], ["Python"]), null);
  assert.equal(journeySearchMatch("  ", ["PhysIQ"], []), null);
  const lateMatch = journeySearchMatch("simulation", ["PhysIQ"], ["Earlier context. ".repeat(20) + "A simulation of human movement."]);
  assert.match(lateMatch!.excerpt!, /simulation/);
});
