import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { buildNotionProperties } = require("../scripts/sync-github-to-notion.cjs");

test("maps GitHub language to the live Notion multi-select schema", () => {
  const properties = buildNotionProperties({
    name: "example",
    html_url: "https://github.com/Itakello/example",
    description: "Example repository",
    language: "TypeScript",
    pushed_at: "2026-07-21T00:00:00Z",
  });

  assert.deepEqual(properties.Language, {
    multi_select: [{ name: "TypeScript" }],
  });
  assert.deepEqual(properties.Status, { status: { name: "To Add" } });
  assert.equal("select" in properties.Language, false);
});

test("omits Language when GitHub has not detected one", () => {
  const properties = buildNotionProperties({
    name: "example",
    html_url: "https://github.com/Itakello/example",
    description: null,
    language: null,
    pushed_at: "2026-07-21T00:00:00Z",
  });

  assert.equal(properties.Language, undefined);
});

test("does not treat the GitHub description as an approved public summary", () => {
  const properties = buildNotionProperties({
    name: "example",
    html_url: "https://github.com/Itakello/example",
    description: "Unreviewed repository description",
    language: "TypeScript",
    pushed_at: "2026-07-21T00:00:00Z",
  });

  assert.equal(properties.Summary, undefined);
});


test("suggests the repository creation year, independent of later pushes", () => {
  const properties = buildNotionProperties({
    name: "example",
    html_url: "https://github.com/Itakello/example",
    created_at: "2022-10-01T00:00:00Z",
    pushed_at: "2026-07-21T00:00:00Z",
  });
  assert.deepEqual(properties.Year, { number: 2022 });
});

test("leaves the year for editorial review when creation metadata is unavailable", () => {
  for (const created_at of [undefined, "not-a-date"]) {
    const properties = buildNotionProperties({
      name: "example",
      html_url: "https://github.com/Itakello/example",
      created_at,
      pushed_at: "2026-07-21T00:00:00Z",
    });
    assert.equal(properties.Year, undefined);
  }
});
