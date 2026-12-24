import { cache } from "react";
import { publicationEnvironment } from "@/lib/publicationEnvironment";
import { loadPublicProjects } from "@/lib/publicProjects";
import { getPayloadPublicationSnapshot } from "@/lib/payloadPublicationSnapshot";
import { workItemsFromProjects } from "@/lib/websiteShowcase";
import type { Locale } from "@/lib/i18n/config";

export const journeyProjects = cache(async (locale: Locale, preview = false, selectedSlug?: string) => {
  const snapshot = preview ? { ...(await (await import("@/lib/payloadPortfolio")).fetchPortfolioPreview(selectedSlug)), digest: "preview", checkedAt: Date.now() } : publicationEnvironment() === "production" ? await getPayloadPublicationSnapshot() : null;
  const { projects, publication } = await loadPublicProjects(locale, snapshot ? { fetchProjects: async () => snapshot.projects } : undefined);
  return { snapshot, publication, items: workItemsFromProjects(projects) };
});
