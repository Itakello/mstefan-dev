import { publicationEnvironment } from "@/lib/publicationEnvironment";
import { fetchGitHubRepos } from "@/lib/github";
import type { Locale } from "@/lib/i18n/config";
import type { PortfolioProject } from "@/lib/portfolioProject";
import { fetchProjectsFromPayload } from "@/lib/payloadPortfolio";
import {
  mergeAndEnrichProjects,
  resolveProjectPublicationState,
} from "@/lib/projectPublication";
import { approvedWebsiteUrls } from "@/lib/websiteShowcase";

type PublicProjectsLoaderOptions = {
  fetchProjects?: () => Promise<PortfolioProject[] | null>;
  fetchRepos?: typeof fetchGitHubRepos;
  vercelEnv?: string;
};

const GITHUB_ENRICHMENT_TIMEOUT_MS = 3_000;

async function loadGitHubEnrichment(fetchRepos: typeof fetchGitHubRepos) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      fetchRepos(),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), GITHUB_ENRICHMENT_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function selectPublicProjectLocale(project: PortfolioProject, locale: Locale) {
  const localizedCopy = project.copy[locale];

  return {
    title: project.title,
    slug: project.slug,
    experienceBranch: project.experienceBranch,
    ...(project.timelineDate ? { timelineDate: project.timelineDate } : {}),
    ...(project.type ? { type: project.type } : {}),
    summary: localizedCopy.summary,
    ...(localizedCopy.shortSummary ? { shortSummary: localizedCopy.shortSummary } : {}),
    ...(project.url ? { url: project.url } : {}),
    ...(project.websiteUrl ? { websiteUrl: project.websiteUrl } : {}),
    ...(project.previewUrls ? { previewUrls: project.previewUrls } : {}),
    ...(project.previewImages ? { previewImages: project.previewImages.map(image => ({ url: image.url, label: locale === "it" ? image.labelIT : image.label })) } : {}),
    ...(project.publicationUrl ? { publicationUrl: project.publicationUrl } : {}),
    ...((locale === "it" ? project.articleUrlIT || project.articleUrl : project.articleUrl) ? { articleUrl: locale === "it" ? project.articleUrlIT || project.articleUrl : project.articleUrl } : {}),
    ...(project.paperUrl ? { paperUrl: project.paperUrl } : {}),
    ...(project.slidesUrl ? { slidesUrl: project.slidesUrl } : {}),
    ...(project.slidesPreviewUrl ? { slidesPreviewUrl: project.slidesPreviewUrl } : {}),
    ...(localizedCopy.publication ? { publication: localizedCopy.publication } : {}),
    ...(project.tags ? { tags: project.tags } : {}),
    ...(project.year ? { year: project.year } : {}),
    ...(project.language ? { language: project.language } : {}),
  };
}

export async function loadPublicProjects(
  locale: Locale,
  {
    fetchProjects = fetchProjectsFromPayload,
    fetchRepos = fetchGitHubRepos,
    vercelEnv = publicationEnvironment(),
  }: PublicProjectsLoaderOptions = {},
) {
  const [repos, payloadResult] = await Promise.all([
    loadGitHubEnrichment(fetchRepos).catch((error) => {
      console.error("Failed to load GitHub repository enrichment data.", error);
      return null;
    }),
    fetchProjects()
      .then((projects) => {
        if (projects) approvedWebsiteUrls(projects);
        return { projects, failed: false };
      })
      .catch((error) => {
        console.error("Failed to load the Payload project publication source.", error);
        return { projects: null, failed: true };
      }),
  ]);

  if (vercelEnv === "production" && (payloadResult.failed || payloadResult.projects === null)) {
    throw new Error("Cannot publish without valid Payload Projects data");
  }

  const payloadProjects = payloadResult.projects
    ? payloadResult.projects.map((project: PortfolioProject) => selectPublicProjectLocale(project, locale))
    : null;
  const publication = resolveProjectPublicationState(
    payloadProjects,
    payloadResult.failed,
  );
  const { groups, orderedYears } = mergeAndEnrichProjects(publication.projects, repos ?? []);

  return {
    groups,
    orderedYears,
    projects: orderedYears.flatMap((year) => groups[year]),
    publication,
  };
}
