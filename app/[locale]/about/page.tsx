import { projectPublicationView } from "@/lib/publicationPresentation";
import { journeyProjects } from "@/lib/journeyProjects";
import { Journey } from "@/components/Journey";
import { PortfolioPreviewRefresh } from "@/components/cms/PortfolioPreviewRefresh";
import { assertProjectStackCoverage } from "@/lib/stack";
import { loadWebsiteStack } from "@/lib/websiteStack";
import { withScreenshotPages } from "@/lib/workItems";
import { AboutContent, AboutLivePreview, AboutCareerLivePreview } from "@/components/cms/AboutContent";
import { notFound } from "next/navigation";

import { journeyAlternates, journeyShare } from "@/lib/journeyShare";
import { getLocalizedMetadata, siteUrl } from "@/lib/i18n/metadata";
import { isSupportedLocale } from "@/lib/i18n/routing";
import styles from "@/components/cms/AboutContent.module.css";

// The server renders the controls before React attaches their handlers.
const captureFirstTap = `(() => {
  let pending;
  function capture(event) {
    const button = event.target.closest?.(".journey-page button:enabled");
    if (!button) return;
    event.stopImmediatePropagation();
    pending ??= button;
  }
  window.addEventListener("click", capture, true);
  window.addEventListener("journey-ready", () => {
    window.removeEventListener("click", capture, true);
    if (pending?.isConnected) pending.click();
  }, { once: true });
})()`;

export const revalidate = 86_400;

export async function generateMetadata({ params, searchParams }: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ project?: string | string[]; experience?: string | string[] }>;
}) {
  const { locale } = await params;
  if (!isSupportedLocale(locale)) notFound();
  const { project, experience } = await searchParams;
  const first = (value?: string | string[]) => (Array.isArray(value) ? value[0] : value) ?? null;
  const entry = await journeyShare(locale, first(project), first(experience));
  const metadata = getLocalizedMetadata(locale, "about");
  if (!entry) return metadata;
  const alternates = await journeyAlternates(locale, entry);
  const title = `${entry.name} · Massimo Stefan`;
  const { description } = entry;
  const images = [{ url: `${siteUrl}/${locale}/about/share-image?${entry.query}`, alt: entry.name }];
  return {
    ...metadata,
    title: { absolute: title },
    description,
    alternates,
    openGraph: { ...metadata.openGraph, title, description, url: alternates.canonical, images },
    twitter: { card: "summary_large_image" as const, title, description, images },
  };
}

export default async function AboutPage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ preview?: string; previewSource?: string; project?: string }>  }) {
  const { locale } = await params;
  if (!isSupportedLocale(locale)) notFound();
  const { getPageContent } = await import("@/lib/cms/pageContent");
  const query = await searchParams;
  const preview = query.preview === "1";
  const portfolioPreview = preview && query.previewSource === "portfolio";
  const careerPreview = preview && query.previewSource === "career";
  const { getCareerContent, careerNow } = await import("@/lib/cms/career");
  const [content, career] = await Promise.all([getPageContent("about", locale, preview && !careerPreview && !portfolioPreview), getCareerContent(locale, careerPreview)]);

  if (!preview || portfolioPreview) {
    const { snapshot, publication, items: projects } = await (portfolioPreview ? journeyProjects(locale, true, query.project) : journeyProjects(locale));
    const stackCatalog = snapshot
      ? { status: "ready" as const, entries: snapshot.stack, message: null }
      : await loadWebsiteStack();
    if (stackCatalog.status === "ready") assertProjectStackCoverage(publication.projects, stackCatalog.entries);
    const items = withScreenshotPages(projects, locale, Boolean(snapshot));
    const notice = publication.message && projectPublicationView(locale, publication.message);
    return (
      <div className="journey-page" data-publication-digest={snapshot?.digest} data-publication-checked-at={snapshot?.checkedAt}>
        <script dangerouslySetInnerHTML={{ __html: captureFirstTap }} />
        {notice && <p role={notice.role} data-project-publication-status={publication.status} className="mb-4 text-sm">{notice.message}</p>}
        {portfolioPreview && <PortfolioPreviewRefresh />}
        <Journey content={content} career={career} locale={locale} now={careerNow()} items={items} stackCatalog={stackCatalog} />
      </div>
    );
  }
  const Content = careerPreview ? AboutCareerLivePreview : preview ? AboutLivePreview : AboutContent;
  return <Content className={styles.page} content={content} career={career} locale={locale} now={careerNow()} />;
}
