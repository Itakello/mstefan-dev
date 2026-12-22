import type { PortfolioProject } from "@/lib/portfolioProject";
import { conversationFor } from "@/lib/conversations";
import { presentationPreviewUrl } from "@/lib/powerPointPreview";
import { portfolioMediaFilename, websitePreviewTargets, isWorkVideo } from "@/lib/websiteShowcase";
import { isStackIconSource, type StackEntry } from "@/lib/stack";

type Localized = string | { en?: string; it?: string } | null;
export type PortfolioTechnology = { name: string; category: string; iconKey: string; proficiency?: string | null; _status?: string };
export type PayloadProjectRow = {
  title: string; slug?: string; experienceBranch?: string | null; _status?: string; type?: PortfolioProject["type"]; summary: Localized; shortSummary?: Localized; publication?: Localized;
  timelineDate?: string | null; year?: string | number | null; url?: string | null; websiteUrl?: string | null; publicationUrl?: string | null;
  articleUrl?: Localized; paperUrl?: string | null; slidesUrl?: string | null; slidesPreviewUrl?: string | null;
  previewUrls?: { url: string }[] | null; previewImages?: { url: string; label?: Localized }[] | null;
  technologies?: { technology: number | PortfolioTechnology; importance?: string }[] | null;
};
function localized(value: Localized | undefined, locale: "en" | "it") {
  return (typeof value === "string" ? value : value?.[locale])?.trim() || "";
}
export function projectFromPayload(project: PayloadProjectRow, {preview = false}: {preview?: boolean} = {}): PortfolioProject {
  const copy = Object.fromEntries((["en", "it"] as const).map(locale => [locale, {
    summary: localized(project.summary, locale), shortSummary: localized(project.shortSummary, locale), publication: localized(project.publication, locale),
  }])) as PortfolioProject["copy"];
  if (!project.title || (!preview && (!copy.en.summary || !copy.it.summary))) throw new Error(`Missing bilingual project content: ${project.title}`);
  const technologies = (project.technologies ?? []).map(({ technology }) => {
    if (typeof technology === "number" || !technology.name || (!preview && technology._status !== "published")) throw new Error(`Unpublished or unresolved technology in ${project.title}`);
    return technology.name;
  });
  for (const value of [project.url, project.websiteUrl, project.publicationUrl, project.paperUrl, project.slidesUrl, localized(project.articleUrl, "en"), localized(project.articleUrl, "it")].filter(Boolean)) {
    const parsed = new URL(value!);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) throw new Error(`Unsafe project URL in ${project.title}`);
  }
  if (project.previewUrls?.length) websitePreviewTargets({websiteUrl: project.websiteUrl || undefined, previewUrls: project.previewUrls.map(item => item.url)});
  if (project.slidesPreviewUrl && (!project.slidesUrl || !presentationPreviewUrl(project.slidesPreviewUrl))) throw new Error(`Invalid presentation preview in ${project.title}`);
  const images = project.previewImages ?? [];
  if (images.length > 10 || new Set(images.map(image => image.url)).size !== images.length) throw new Error(`Invalid gallery in ${project.title}`);
  for (const image of images) {
    if (!preview && (!localized(image.label, "en") || !localized(image.label, "it"))) throw new Error(`Missing bilingual image caption in ${project.title}`);
    if (portfolioMediaFilename(image.url) || conversationFor(image.url) || isWorkVideo(image.url) || /^\/work-previews\/[a-z0-9-]+\.(png|svg|webp)$/.test(image.url)) continue;
    const url = new URL(image.url);
    if (url.protocol !== "https:" || url.username || url.password || url.port || !["raw.githubusercontent.com", "previews.mstefan.dev"].includes(url.hostname)) throw new Error(`Unsafe gallery URL in ${project.title}`);
  }
  return {
    title: project.title, slug: project.slug, experienceBranch: project.experienceBranch || undefined, type: project.type, copy, status: "Added", tags: technologies,
    ...(project.timelineDate ? { timelineDate: project.timelineDate } : {}),
    ...(project.year ? { year: String(project.year) } : {}),
    ...Object.fromEntries((["url", "websiteUrl", "publicationUrl", "paperUrl", "slidesUrl", "slidesPreviewUrl"] as const).flatMap(key => project[key] ? [[key, project[key]]] : [])),
    articleUrl: localized(project.articleUrl, "en") || undefined, articleUrlIT: localized(project.articleUrl, "it") || undefined,
    previewUrls: project.previewUrls?.length ? project.previewUrls.map(item => item.url) : undefined,
    previewImages: project.previewImages?.length ? project.previewImages.map(image => ({url: image.url, label: localized(image.label, "en"), labelIT: localized(image.label, "it")})) : undefined,
  };
}
export function technologyFromPayload(technology: PortfolioTechnology): StackEntry {
  if (!technology.name || !technology.category || !isStackIconSource(technology.iconKey)) throw new Error(`Invalid technology: ${technology.name}`);
  return { name: technology.name, category: technology.category, iconKey: technology.iconKey, proficiency: technology.proficiency || undefined };
}
async function publishedRows(collection: "projects" | "technologies", preview = false) {
  const [{ getPayload }, { default: config }] = await Promise.all([import("payload"), import("@payload-config")]);
  const payload = await getPayload({config});
  const user = preview ? (await payload.auth({ headers: await (await import("next/headers")).headers() })).user : null;
  if (preview && !user) (await import("next/navigation")).notFound();
  const result = await payload.find({ collection, locale: "all", fallbackLocale: false, draft: preview, user,
    overrideAccess: !preview, where: preview ? {} : { _status: { equals: "published" } }, pagination: false, depth: 1, sort: "slug" });
  return result.docs;
}
export async function fetchProjectsFromPayload(): Promise<PortfolioProject[]> {
  return (await publishedRows("projects") as unknown as PayloadProjectRow[]).map(project => projectFromPayload(project));
}
export async function fetchStackFromPayload(): Promise<StackEntry[]> {
  return (await publishedRows("technologies") as unknown as PortfolioTechnology[]).map(technologyFromPayload);
}

export function portfolioPreviewFromRows(projects: PayloadProjectRow[], stack: PortfolioTechnology[], selectedSlug?: string) {
  const selected = projects.filter(project => project._status === "published" || project.slug === selectedSlug);
  return {
    projects: selected.map(project => projectFromPayload(project, {preview: true})),
    stack: stack.filter(technology => technology.name && technology.category && isStackIconSource(technology.iconKey)).map(technologyFromPayload),
  };
}
export async function fetchPortfolioPreview(selectedSlug?: string) {
  const [projects, stack] = await Promise.all([publishedRows("projects", true), publishedRows("technologies", true)]);
  return portfolioPreviewFromRows(projects as unknown as PayloadProjectRow[], stack as unknown as PortfolioTechnology[], selectedSlug);
}
