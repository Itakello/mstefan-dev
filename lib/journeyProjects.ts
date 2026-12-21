import { cache } from "react";
import { publicationEnvironment } from "@/lib/publicationEnvironment";
import { loadPublicProjects } from "@/lib/publicProjects";
import { getNotionPublicationSnapshot } from "@/lib/notionPublicationSnapshot";
import { workItemsFromProjects } from "@/lib/websiteShowcase";
import type { Locale } from "@/lib/i18n/config";

export const journeyProjects = cache(async (locale: Locale) => {
  const snapshot = publicationEnvironment() === "production" ? await getNotionPublicationSnapshot() : null;
  const { projects, publication } = await loadPublicProjects(locale, snapshot ? { fetchProjects: async () => snapshot.projects } : undefined);
  return { snapshot, publication, items: workItemsFromProjects(projects) };
});
