import assert from "node:assert/strict";
import test from "node:test";

import { readFile } from "node:fs/promises";
import { fetchGitHubRepos } from "../lib/github";
import {
  PUBLICATION_CACHE_TAG,
  PUBLICATION_REVALIDATE_SECONDS,
} from "../lib/publicationCache";

test("uses a daily recovery refresh for event-driven publication", async () => {
  assert.equal(PUBLICATION_REVALIDATE_SECONDS, 86_400);
  for (const route of ["../app/[locale]/page.tsx", "../app/[locale]/about/page.tsx"]) {
    const source = await readFile(new URL(route, import.meta.url), "utf8");
    const declaration = source.match(/^export const revalidate = ([\d_]+);$/m);
    assert.ok(declaration, `Missing static revalidate export in ${route}`);
    assert.equal(Number(declaration[1].replaceAll("_", "")), PUBLICATION_REVALIDATE_SECONDS);
  }
});

test("tags GitHub enrichment for webhook invalidation", async () => {
  let requestInit: RequestInit & { next?: { revalidate?: number; tags?: string[] } } | undefined;
  const repositories = await fetchGitHubRepos(async (_input, init) => {
    requestInit = init as typeof requestInit;
    return Response.json([]);
  });

  assert.deepEqual(repositories, []);
  assert.equal(requestInit?.cache, undefined);
  assert.equal(requestInit?.signal instanceof AbortSignal, true);
  assert.deepEqual(requestInit?.next, {
    revalidate: PUBLICATION_REVALIDATE_SECONDS,
    tags: [PUBLICATION_CACHE_TAG],
  });
});
