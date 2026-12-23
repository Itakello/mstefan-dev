import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { saveRepositorySuggestion } from "../lib/repositorySuggestions";
import type { Payload } from "payload";
const require = createRequire(import.meta.url);
const { buildSuggestion } = require("../scripts/sync-github-to-payload.cjs");

test("discovery creates suggestions with evidence and no publication fields", () => {
  const proposal = buildSuggestion({ name: "example", language: "Python" }, ["FastAPI"]);
  assert.deepEqual(proposal.evidence.technologies, ["FastAPI"]);
  assert.equal(proposal.repository.language, "Python");
  assert.equal(proposal._status, undefined);
  assert.equal(proposal.summary, undefined);
});

test("repeat discovery preserves review status without touching projects", async () => {
  const writes: unknown[] = [];
  const payload = {
    find: async () => ({ docs: [{ id: 4, status: "dismissed" }] }),
    update: async (args: unknown) => { writes.push(args); return args; },
    create: async () => { throw new Error("must update existing suggestion"); },
  } as unknown as Payload;
  await saveRepositorySuggestion(payload, { repository: "https://github.com/Itakello/example", title: "example", evidence: {} });
  assert.deepEqual(writes, [{ collection: "repository-suggestions", id: 4, data: {
    repository: "https://github.com/Itakello/example", title: "example", evidence: {},
  }, overrideAccess: true }]);
});

test("unchanged discovery performs no writes", async () => {
  const suggestion = { repository: "https://github.com/Itakello/example", title: "example", evidence: { source: "github", technologies: ["React"] } };
  const current = { ...suggestion, id: 8, status: "reviewed" };
  const payload = {
    find: async () => ({ docs: [current] }),
    update: async () => { throw new Error("must skip unchanged evidence"); },
    create: async () => { throw new Error("must reuse existing suggestion"); },
  } as unknown as Payload;
  assert.equal(await saveRepositorySuggestion(payload, suggestion), current);
});
