import { Journey } from "@/components/Journey";
import { publicationEnvironment } from "@/lib/publicationEnvironment";
import { loadPublicProjects } from "@/lib/publicProjects";
import { getNotionPublicationSnapshot } from "@/lib/notionPublicationSnapshot";
import { assertProjectStackCoverage } from "@/lib/stack";
import { loadWebsiteStack } from "@/lib/websiteStack";
import { withScreenshotPages } from "@/lib/workItems";
import { workItemsFromProjects } from "@/lib/websiteShowcase";
import { AboutContent, AboutLivePreview, AboutCareerLivePreview } from "@/components/cms/AboutContent";
import { notFound } from "next/navigation";

import { getLocalizedMetadata } from "@/lib/i18n/metadata";
import { isSupportedLocale } from "@/lib/i18n/routing";
import styles from "@/components/cms/AboutContent.module.css";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isSupportedLocale(locale)) notFound();
  return getLocalizedMetadata(locale, "about");
}

export default async function AboutPage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ preview?: string; previewSource?: string }> }) {
  const { locale } = await params;
  if (!isSupportedLocale(locale)) notFound();
  const { getPageContent } = await import("@/lib/cms/pageContent");
  const query = await searchParams;
  const preview = query.preview === "1";
  const careerPreview = preview && query.previewSource === "career";
  const { getCareerContent } = await import("@/lib/cms/career");
  const [content, career] = await Promise.all([getPageContent("about", locale, preview && !careerPreview), getCareerContent(locale, careerPreview)]);

  if (!preview) {
    const snapshot = publicationEnvironment() === "production"
      ? await getNotionPublicationSnapshot()
      : null;
    const [{ projects, publication }, stackCatalog] = await Promise.all([
      loadPublicProjects(locale, snapshot ? { fetchProjects: async () => snapshot.projects } : undefined),
      snapshot ? { status: "ready" as const, entries: snapshot.stack, message: null } : loadWebsiteStack(),
    ]);
    if (stackCatalog.status === "ready") assertProjectStackCoverage(publication.projects, stackCatalog.entries);
    const items = withScreenshotPages(workItemsFromProjects(projects), locale, Boolean(snapshot));
    return <Journey content={content} career={career} locale={locale} now={Date.now()} items={items} stackCatalog={stackCatalog} />;
  }
  const Content = careerPreview ? AboutCareerLivePreview : preview ? AboutLivePreview : AboutContent;
  return <Content className={styles.page} content={content} career={career} locale={locale} now={Date.now()} />;
}
