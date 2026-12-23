import assert from "node:assert/strict";
import test from "node:test";

import type { PortfolioProject } from "../lib/portfolioProject";
import { loadPayloadPublicationSnapshot, refreshPayloadPublicationSnapshot } from "../lib/payloadPublicationSnapshot";
import { observePublication } from "../lib/publicationObservation";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { StackEntry } from "../lib/stack";

const projects: PortfolioProject[] = [{
  title: "Example",
  copy: { en: { summary: "English" }, it: { summary: "Italiano" } },
  tags: ["TypeScript"],
  language: "TypeScript",
  status: "Added",
  previewImages: [{ url: "/work-previews/physiq-puzzles.png", label: "Puzzle", labelIT: "Puzzle" }],
}];
const stack: StackEntry[] = [{ name: "TypeScript", category: "Language", iconKey: "logos:typescript-icon" }];

test("publishes one validated Projects and Stack snapshot", async () => {
  let validated: readonly StackEntry[] | undefined;
  const snapshot = await refreshPayloadPublicationSnapshot({
    fetchProjects: async () => projects,
    fetchStack: async () => stack,
    validateIcons: async (entries) => { validated = entries; },
  });

  assert.deepEqual(snapshot, {
    projects,
    stack,
    digest: snapshot.digest,
    checkedAt: snapshot.checkedAt,
  });
  assert.match(snapshot.digest, /^[a-f0-9]{64}$/);
  assert.equal(Number.isFinite(snapshot.checkedAt), true);
  assert.deepEqual(validated, stack);
});

test("rejects the entire snapshot when either Payload source is unavailable", async () => {
  await assert.rejects(loadPayloadPublicationSnapshot({
    fetchProjects: async () => null,
    fetchStack: async () => stack,
  }), /Projects source is unavailable/);
  await assert.rejects(loadPayloadPublicationSnapshot({
    fetchProjects: async () => projects,
    fetchStack: async () => null,
  }), /Stack source is unavailable or empty/);
});

test("does not return the snapshot when project-stack coverage or icon validation fails", async () => {
  await assert.rejects(loadPayloadPublicationSnapshot({
    fetchProjects: async () => [{ ...projects[0], tags: ["Unlisted"] }],
    fetchStack: async () => stack,
  }), /missing Stack entries/);
  await assert.rejects(refreshPayloadPublicationSnapshot({
    fetchProjects: async () => projects,
    fetchStack: async () => stack,
    validateIcons: async () => { throw new Error("icon unavailable"); },
  }), /icon unavailable/);
});

test("allows an empty approved Projects result so withdrawals are published", async () => {
  const snapshot = await loadPayloadPublicationSnapshot({
    fetchProjects: async () => [],
    fetchStack: async () => stack,
  });

  assert.deepEqual(snapshot.projects, []);
});

test("requires an image or an approved website screenshot for each published project", async () => {
  const project = projects[0];
  const video = { url: "/work-previews/physiq-simulation.mp4", label: "Simulation", labelIT: "Simulazione" };
  const load = (overrides: Partial<PortfolioProject>) => loadPayloadPublicationSnapshot({
    fetchProjects: async () => [{ ...project, ...overrides }],
    fetchStack: async () => stack,
  });
  await assert.rejects(load({ previewImages: undefined }), /Missing public project preview image: Example/);
  await assert.rejects(load({ previewImages: [video] }), /Missing public project preview image: Example/);
  await load({ previewImages: [video, ...project.previewImages!] });
  await load({ previewImages: undefined, websiteUrl: "https://www.mstefan.dev/" });
});

test("rejects a source snapshot superseded by a Payload change during refresh", async () => {
  const directory = await mkdtemp(join(tmpdir(), "publication-race-"));
  const previous = process.env.PAYLOAD_DATA_DIR;
  process.env.PAYLOAD_DATA_DIR = directory;
  try {
    await assert.rejects(refreshPayloadPublicationSnapshot({
      fetchProjects: async () => {
        await observePublication({ kind: "event" });
        return projects;
      },
      fetchStack: async () => stack,
      validateIcons: async () => {},
    }), /Payload changed during publication refresh/);
    const metrics = await readFile(join(directory, "publication-health", "metrics.prom"), "utf8");
    assert.match(metrics, /website_publication_refresh_failed 1\n/);
    assert.match(metrics, /website_publication_last_success_timestamp_seconds 0\n/);
  } finally {
    if (previous === undefined) delete process.env.PAYLOAD_DATA_DIR;
    else process.env.PAYLOAD_DATA_DIR = previous;
    await rm(directory, { recursive: true, force: true });
  }
});
