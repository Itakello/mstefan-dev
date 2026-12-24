import { projectPublicationView } from "@/lib/publicationPresentation";
import { journeyProjects } from "@/lib/journeyProjects";
import { Journey } from "@/components/Journey";
import { PortfolioPreviewRefresh } from "@/components/cms/PortfolioPreviewRefresh";
import { assertProjectStackCoverage } from "@/lib/stack";
import { loadWebsiteStack } from "@/lib/websiteStack";
import { withScreenshotPages } from "@/lib/workItems";
import { AboutContent, AboutLivePreview, AboutCareerLivePreview } from "@/components/cms/AboutContent";
import { notFound } from "next/navigation";

import { getLocalizedMetadata } from "@/lib/i18n/metadata";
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
  searchParams: Promise<{ project?: string }>;
}) {
  const { locale } = await params;
  if (!isSupportedLocale(locale)) notFound();
  const requested = (await searchParams).project;
  const metadata = getLocalizedMetadata(locale, "about");
  const project = requested ? (await journeyProjects(locale)).items.find(item => item.slug === requested) : undefined;
  if (!project) return metadata;
  const path = `/${locale}/about?project=${encodeURIComponent(project.slug!)}`;
  const image = `https://www.mstefan.dev/${locale}/about/share-image?project=${encodeURIComponent(project.slug!)}`;
  const title = `${project.name} · Massimo Stefan`;
  const description = project.shortDescription || project.description;
  return {
    ...metadata,
    title: { absolute: title },
    description,
    alternates: {
      canonical: path,
      languages: Object.fromEntries(["en", "it"].map(lang => [lang, `/${lang}/about?project=${encodeURIComponent(project.slug!)}`])),
    },
    openGraph: { ...metadata.openGraph, title, description, url: path, images: [{ url: image, alt: project.name }] },
    twitter: { card: "summary_large_image" as const, title, description, images: [image] },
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
    const { snapshot, publication, items: projects } = await journeyProjects(locale, portfolioPreview, query.project);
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
