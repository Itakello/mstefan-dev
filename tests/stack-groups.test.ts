import assert from "node:assert/strict";
import test from "node:test";

import {
  displayStackCategory,
  groupStackEntries,
  type StackEntry,
} from "../lib/stack";

test("localizes portfolio categories", () => {
  assert.equal(displayStackCategory("Languages & Markup", "it"), "Linguaggi e markup");
  assert.equal(displayStackCategory("Platforms & Applications", "en"), "Platforms & Applications");
  assert.equal(displayStackCategory("Untranslated", "it"), "Untranslated");
});

function stack(name: string, category: string): StackEntry {
  return {
    name,
    category,
    iconKey: "lucide:box",
  };
}

test("groups Stack entries by their canonical Notion category", () => {
  assert.deepEqual(
    groupStackEntries([
      stack("React", "Frameworks & Runtimes"),
      stack("Python", "Languages & Markup"),
      stack("TypeScript", "Languages & Markup"),
      stack("MongoDB", "Databases & Storage"),
    ]),
    [
      { category: "Languages & Markup", entries: [stack("Python", "Languages & Markup"), stack("TypeScript", "Languages & Markup")] },
      { category: "Frameworks & Runtimes", entries: [stack("React", "Frameworks & Runtimes")] },
      { category: "Databases & Storage", entries: [stack("MongoDB", "Databases & Storage")] },
    ],
  );
});

test("keeps new categories visible with a deterministic fallback order", () => {
  assert.deepEqual(
    groupStackEntries([stack("Second", "Zed"), stack("First", "Alpha")]).map(({ category }) => category),
    ["Alpha", "Zed"],
  );
});
