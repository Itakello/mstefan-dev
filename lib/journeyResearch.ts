import type { CareerContent } from "./cms/career-media";
import type { ShowcaseWebsite } from "./websiteShowcase";
import { repositoryUrlKey } from "./projectPublication";
import { selectionSlugs } from "./selectionSlugs";

export type JourneyExperience = NonNullable<CareerContent["jobs"]>[number];

export function researchBranch(project: ShowcaseWebsite) {
  switch (repositoryUrlKey(project.sourceUrl ?? "")) {
    case "https://github.com/itakello/physiq": return "research/amsterdam";
    case "https://github.com/mobs-fbk/llm_interaction_simulator": return "research/mobs-fbk";
  }
}

export function researchExperience(project: ShowcaseWebsite, jobs: JourneyExperience[]) {
  const branch = researchBranch(project);
  return branch ? jobs.find(job => job.branchName === branch) : undefined;
}

export function projectBranch(project: ShowcaseWebsite) {
  if (!project.sourceUrl && project.slug === "explainable-ai") return "education/trento-bachelor";
  switch (repositoryUrlKey(project.sourceUrl ?? "")) {
    case "https://github.com/itakello/co-voyager":
    case "https://github.com/itakello/rec":
    case "https://github.com/itakello/prune_on_tom": return "education/trento-master";
    case "https://github.com/itakello/lecture_summarizer": return "education/trento-master";
    case "https://github.com/itakello/plantalot": return "education/trento-bachelor";
    case "https://github.com/davideberga/nevegapp": return "education/segato";
    default: return researchBranch(project);
  }
}

export function projectExperience(project: ShowcaseWebsite, jobs: JourneyExperience[]) {
  const branch = projectBranch(project);
  return branch ? jobs.find(job => job.branchName === branch) : undefined;
}

export function projectOriginExperience(project: ShowcaseWebsite, jobs: JourneyExperience[]) {
  const experience = projectExperience(project, jobs);
  if (!experience || !researchBranch(project)) return experience;
  const parent = experience.parentBranchName;
  if (!parent) return undefined;
  return jobs.find(job => job.branchName === parent && job !== experience);
}

export function experienceProjects(experience: JourneyExperience | undefined, jobs: JourneyExperience[], projects: ShowcaseWebsite[]) {
  if (!experience?.branchName) return [];
  const sortDate = (project: ShowcaseWebsite) => {
    const research = researchExperience(project, jobs);
    const date = research?.endDate ? Date.parse(research.endDate) : Date.UTC(Number(project.year), 0, 1);
    return Number.isFinite(date) ? date : -Infinity;
  };
  return projects.filter(project => {
    if (researchBranch(project)) return projectOriginExperience(project, jobs) === experience;
    return projectBranch(project) === experience.branchName;
  }).sort((a, b) => sortDate(b) - sortDate(a));
}

export function journeySelection(projects: ShowcaseWebsite[], jobs: JourneyExperience[], projectSlug: string | null, experienceSlug: string | null) {
  const project = projects.find(item => (item.slug ?? item.id) === projectSlug);
  if (project) return { project, experience: researchExperience(project, jobs) };
  const slugs = selectionSlugs(jobs.map(job => (job.branchName ?? "").replace(/^[^/]+\//, "")));
  const experience = jobs[slugs.indexOf(experienceSlug ?? "")];
  return { experience, project: experience?.branchName ? projects.find(item => researchBranch(item) === experience.branchName) : undefined };
}

export function experienceChildren(experience: JourneyExperience | null, jobs: JourneyExperience[], projects: ShowcaseWebsite[]) {
  if (!experience?.branchName) return [];
  return jobs.filter(job => job !== experience && job.parentBranchName === experience.branchName
    && !projects.some(project => researchExperience(project, jobs) === job));
}
