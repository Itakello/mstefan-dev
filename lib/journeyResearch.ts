import type { CareerContent } from "./cms/career-media";
import type { ShowcaseWebsite } from "./websiteShowcase";
import { selectionSlugs } from "./selectionSlugs";

export type JourneyExperience = NonNullable<CareerContent["jobs"]>[number];

export function researchBranch(project: ShowcaseWebsite) {
  return project.experienceBranch?.startsWith("research/") ? project.experienceBranch : undefined;
}

export function researchExperience(project: ShowcaseWebsite, jobs: JourneyExperience[]) {
  const branch = researchBranch(project);
  return branch ? jobs.find(job => job.branchName === branch) : undefined;
}

export function projectBranch(project: ShowcaseWebsite) {
  return project.experienceBranch;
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
  if (experience && !experience.branchName) return [];
  return projects.filter(project => {
    if (!experience) return !projectBranch(project);
    if (researchBranch(project)) return projectOriginExperience(project, jobs) === experience;
    return projectBranch(project) === experience.branchName;
  });
}

export function journeyRelations(projects: ShowcaseWebsite[], children: JourneyExperience[], jobs: JourneyExperience[]) {
  const start = (value?: string | null) => {
    const date = Date.parse(value ?? "");
    return Number.isFinite(date) ? date : -Infinity;
  };
  return [
    ...projects.map(project => {
      const combined = researchExperience(project, jobs);
      return { project, combined, time: start(combined?.startDate ?? project.timelineDate ?? project.year) };
    }),
    ...children.map(child => ({ child, time: start(child.startDate) })),
  ].sort((a, b) => b.time - a.time);
}

export function experienceSlugs(jobs: JourneyExperience[]) {
  return selectionSlugs(jobs.map(job => (job.branchName ?? "").replace(/^[^/]+\//, "")));
}

export function experienceTitle(experience: JourneyExperience) {
  return `${experience.role} · ${experience.company}`;
}

export function journeySelection(projects: ShowcaseWebsite[], jobs: JourneyExperience[], projectSlug: string | null, experienceSlug: string | null) {
  const project = projects.find(item => (item.slug ?? item.id) === projectSlug);
  if (project) return { project, experience: researchExperience(project, jobs) };
  const slugs = experienceSlugs(jobs);
  const experience = jobs[slugs.indexOf(experienceSlug ?? "")];
  return { experience, project: experience?.branchName ? projects.find(item => researchBranch(item) === experience.branchName) : undefined };
}

export function experienceChildren(experience: JourneyExperience | null, jobs: JourneyExperience[], projects: ShowcaseWebsite[]) {
  if (!experience) return jobs.filter(job => !job.parentBranchName);
  if (!experience.branchName) return [];
  return jobs.filter(job => job !== experience && job.parentBranchName === experience.branchName
    && !projects.some(project => researchExperience(project, jobs) === job));
}
