import { selectionSlugs } from "./selectionSlugs";
import type { Locale } from "./i18n/config";
import { isGitHubRepositoryUrl } from "./projectPresentation";
import type { Project, ProjectType } from "./projectPublication";

const PERSONAL_SITE_ORIGIN = "https://www.mstefan.dev";
export type ShowcaseWebsite = { id: string; slug?: string; experienceBranch?: string; type?: ProjectType; url?: string; sourceUrl?: string; preview: boolean; previewUrls?: string[]; previewImages?: { url: string; label: string }[]; screenshotPages?: { url: string; label: string; screenshots: { desktop: string; mobile: string } }[]; name: string; description: string; shortDescription?: string; year?: string; timelineDate?: string; publicationUrl?: string; articleUrl?: string; paperUrl?: string; slidesUrl?: string; slidesPreviewUrl?: string; publication?: string; language?: string; tags?: string[] };

export function portfolioMediaFilename(url: string) {
  return /^\/api\/media\/file\/([a-z0-9-]+\.(?:png|webp|jpe?g|gif))$/i.exec(url)?.[1];
}

export function isWorkVideo(url: string): boolean {
  return /^\/work-previews\/[a-z0-9-]+\.mp4$/.test(url);
}

export function firstWorkImage(media?: readonly { url: string }[]): string | undefined {
  return media?.find(({ url }) => /\.(?:avif|gif|jpe?g|png|svg|webp)$/i.test(url.split(/[?#]/, 1)[0]))?.url;
}

export function websitePreviewTargets(project: { websiteUrl?: string; previewUrls?: string[] }): string[] {
  const extras = project.previewUrls ?? [];
  if (!project.websiteUrl) {
    if (extras.length) throw new Error("Preview URLs require an approved website URL");
    return [];
  }
  if (extras.length > 9) throw new Error("Preview URLs allow at most 10 total pages");
  const targets: string[] = [];
  for (const value of [project.websiteUrl, ...extras]) {
    let url: URL;
    try { url = new URL(value); } catch { throw new Error("Invalid approved website URL"); }
    if (!/^https:\/\//i.test(value.trim()) || url.protocol !== "https:" || url.username || url.password || url.href.includes("#")
      || (targets.length && url.origin !== new URL(targets[0]).origin) || targets.includes(url.href)) {
      throw new Error("Invalid or duplicate approved website URL in Preview URLs");
    }
    targets.push(url.href);
  }
  return targets;
}

export function approvedWebsiteUrls(projects: readonly { websiteUrl?: string; previewUrls?: string[] }[]): (string | undefined)[] {
  const seen = new Set<string>();
  return projects.map(project => {
    const websiteUrl = websitePreviewTargets(project)[0];
    if (!websiteUrl) return undefined;
    if (seen.has(websiteUrl)) throw new Error("Invalid or duplicate approved website URL");
    seen.add(websiteUrl);
    return websiteUrl;
  });
}

export function workItemsFromProjects(projects: readonly Project[]): ShowcaseWebsite[] {
  const urls = approvedWebsiteUrls(projects);
  const slugs = selectionSlugs(projects.map(project => project.title));
  return projects.map((project, index) => {
    const metadata = { slug: project.slug || slugs[index], experienceBranch: project.experienceBranch, type: project.type, name: project.title, description: project.summary, shortDescription: project.shortSummary,
      publicationUrl: project.publicationUrl, articleUrl: project.articleUrl, paperUrl: project.paperUrl, slidesUrl: project.slidesUrl, slidesPreviewUrl: project.slidesPreviewUrl, publication: project.publication,
      year: project.year, timelineDate: project.timelineDate, language: project.language, tags: project.tags,
      previewUrls: project.previewUrls, previewImages: project.previewImages,
      sourceUrl: isGitHubRepositoryUrl(project.url) ? project.url : undefined };
    const websiteUrl = urls[index];
    if (!websiteUrl) return { ...metadata, id: `project-${index}`,
      url: metadata.sourceUrl ? undefined : project.url, preview: false };
    const url = new URL(websiteUrl);
    return { ...metadata, id: url.href, url: url.href, preview: true };
  });
}

export function websitePreviewUrl(
  website: ShowcaseWebsite,
  locale: Locale,
) {
  if (!website.url) return undefined;
  if (!website.preview) return website.url;
  const url = new URL(website.url);
  const personalSite = [PERSONAL_SITE_ORIGIN, "https://mstefan.dev"].includes(url.origin);
  if (url.origin === "https://www.thekarakaltimes.com") {
    const pathname = url.pathname.replace(/^\/en(?=\/|$)/, "");
    url.pathname = locale === "en" ? `/en${pathname.replace(/^\/$/, "")}` : pathname || "/";
    return url.href;
  }
  if (!personalSite) return website.url;
  url.pathname = `/${locale}${url.pathname.replace(/^\/(en|it)(?=\/|$)/, "").replace(/^\/$/, "")}`;
  return url.href;
}
