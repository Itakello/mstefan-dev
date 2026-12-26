import { formatDatedCareerPeriod } from "./career-timeline";
import { careerNow, getCareerContent } from "./cms/career";
import { supportedLocales, type Locale } from "./i18n/config";
import { getCopy } from "./i18n/copy";
import { journeyProjects } from "./journeyProjects";
import { experienceSlugs, experienceTitle, journeySelection } from "./journeyResearch";

function excerpt(text: string) {
  const summary = text.trim().replace(/\s+/g, " ");
  if (summary.length <= 165) return summary;
  const start = summary.slice(0, 165);
  const sentence = start.lastIndexOf(". ");
  return sentence >= 80 ? start.slice(0, sentence + 1) : start.replace(/\s+\S*$/, "") + "…";
}

export async function journeyShare(locale: Locale, projectSlug: string | null, experienceSlug: string | null) {
  if (!projectSlug && !experienceSlug) return;
  const [{ items }, career] = await Promise.all([
    journeyProjects(locale),
    experienceSlug ? getCareerContent(locale, false) : null,
  ]);
  const { project, experience } = journeySelection(items, career?.jobs ?? [], projectSlug, experienceSlug);
  if (project?.slug) {
    const description = project.shortDescription || project.description;
    return {
      query: `project=${encodeURIComponent(project.slug)}`,
      name: project.name,
      description,
      imageText: description.slice(0, 180),
      caption: [project.year, project.type && getCopy(locale).work.types[project.type]].filter(Boolean).join(" · "),
    };
  }
  if (!experience || !experienceSlug) return;
  const period = formatDatedCareerPeriod(experience, locale, careerNow());
  const name = experienceTitle(experience);
  const story = excerpt(experience.summary || "");
  return {
    query: `experience=${encodeURIComponent(experienceSlug)}`,
    branch: experience.branchName,
    name,
    description: story || [getCopy(locale).nav.about, name, experience.place, period].filter(Boolean).join(" · "),
    imageText: story || experience.place,
    caption: period,
  };
}

export async function journeyAlternates(locale: Locale, entry: NonNullable<Awaited<ReturnType<typeof journeyShare>>>) {
  const languages: Record<string, string> = {};
  for (const language of supportedLocales) {
    let query = entry.query;
    if (entry.branch && language !== locale) {
      const jobs = (await getCareerContent(language, false)).jobs ?? [];
      const index = jobs.findIndex(job => job.branchName === entry.branch);
      if (index === -1) continue;
      query = `experience=${experienceSlugs(jobs)[index]}`;
    }
    languages[language] = `/${language}/about?${query}`;
  }
  return { canonical: languages[locale], languages };
}
