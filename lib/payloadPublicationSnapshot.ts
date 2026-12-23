import { createHash } from "node:crypto";
import { cache } from "react";

import type { PortfolioProject } from "@/lib/portfolioProject";
import { fetchProjectsFromPayload, fetchStackFromPayload } from "@/lib/payloadPortfolio";
import { assertProjectStackCoverage, type StackEntry } from "@/lib/stack";
import { approvedWebsiteUrls, firstWorkImage } from "@/lib/websiteShowcase";
import { validateStackIcons } from "@/lib/websiteStack";
import { publicationGeneration, safelyObservePublication } from "@/lib/publicationObservation";

export type PayloadPublicationSnapshot = {
  projects: PortfolioProject[];
  stack: StackEntry[];
  digest: string;
  checkedAt: number;
};

type SnapshotOptions = {
  fetchProjects?: () => Promise<PortfolioProject[] | null>;
  fetchStack?: () => Promise<StackEntry[] | null>;
};

type RefreshOptions = SnapshotOptions & {
  validateIcons?: (entries: readonly StackEntry[]) => Promise<void>;
};

export async function loadPayloadPublicationSnapshot({
  fetchProjects = fetchProjectsFromPayload,
  fetchStack = fetchStackFromPayload,
}: SnapshotOptions = {}): Promise<PayloadPublicationSnapshot> {
  const startedAt = Date.now();
  const generation = publicationGeneration();
  const [projects, stack] = await Promise.all([fetchProjects(), fetchStack()]);
  if (projects === null) throw new Error("Payload Projects source is unavailable");
  if (stack === null || stack.length === 0) throw new Error("Payload Stack source is unavailable or empty");

  const websiteUrls = approvedWebsiteUrls(projects);
  const missingImages = projects.filter((project, index) => !websiteUrls[index] && !firstWorkImage(project.previewImages));
  if (missingImages.length) {
    throw new Error(`Missing public project preview image: ${missingImages.map(project => project.title).join(", ")}`);
  }
  assertProjectStackCoverage(projects, stack);
  if (generation !== publicationGeneration()) throw new Error("Payload changed during publication refresh");
  const digest = createHash("sha256").update(JSON.stringify({ projects, stack })).digest("hex");
  return { projects, stack, digest, checkedAt: startedAt };
}

export async function refreshPayloadPublicationSnapshot(options: RefreshOptions = {}) {
  const startedAt = Date.now();
  const generation = publicationGeneration();
  try {
    const snapshot = await loadPayloadPublicationSnapshot(options);
    await (options.validateIcons ?? validateStackIcons)(snapshot.stack);
    if (generation !== publicationGeneration()) throw new Error("Payload changed during publication refresh");
    await safelyObservePublication({ kind: "success", startedAt: snapshot.checkedAt, digest: snapshot.digest,
      projects: snapshot.projects.length, stack: snapshot.stack.length });
    if (generation !== publicationGeneration()) throw new Error("Payload changed during publication refresh");
    return snapshot;
  } catch (error) {
    await safelyObservePublication({ kind: "failure", startedAt });
    throw error;
  }
}

export const getPayloadPublicationSnapshot = cache(() => refreshPayloadPublicationSnapshot());
