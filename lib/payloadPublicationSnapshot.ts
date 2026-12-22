import { createHash } from "node:crypto";
import { unstable_cache } from "next/cache";

import type { PortfolioProject } from "@/lib/portfolioProject";
import { fetchProjectsFromPayload, fetchStackFromPayload } from "@/lib/payloadPortfolio";
import { PUBLICATION_CACHE_TAG, PUBLICATION_REVALIDATE_SECONDS } from "@/lib/publicationCache";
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
  loadSnapshot?: () => Promise<PayloadPublicationSnapshot>;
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
    const snapshot = await (options.loadSnapshot ?? (() => loadPayloadPublicationSnapshot(options)))();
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

const loadCachedSnapshot = unstable_cache(
  async () => {
    const startedAt = Date.now();
    try {
      return await loadPayloadPublicationSnapshot();
    } catch (error) {
      await safelyObservePublication({ kind: "failure", startedAt });
      throw error;
    }
  },
  ["payload-publication-snapshot-v1", createHash("sha256").update(JSON.stringify([
    process.env.PAYLOAD_DATA_DIR,
  ])).digest("hex")],
  { revalidate: PUBLICATION_REVALIDATE_SECONDS, tags: [PUBLICATION_CACHE_TAG] },
);

export function getPayloadPublicationSnapshot() {
  // Next bypasses nested unstable_cache reads; validate after the source cache returns.
  return refreshPayloadPublicationSnapshot({ loadSnapshot: loadCachedSnapshot });
}
