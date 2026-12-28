import assert from "node:assert/strict";
import { test } from "node:test";
import { experienceChildren, experienceProjects, journeyRelations, journeySelection, projectBranch, projectExperience, projectOriginExperience, researchBranch, researchExperience, type JourneyExperience } from "../lib/journeyResearch";
import type { ShowcaseWebsite } from "../lib/websiteShowcase";

const experience = { branchName: "research/amsterdam", parentBranchName: "education/trento-master", company: "University of Amsterdam", role: "Thesis research", startDate: "2024-09-01", endDate: "2024-12-31" } as JourneyExperience;
const project: ShowcaseWebsite = { id: "physiq", slug: "physiq", name: "Renamed research", description: "Published story", preview: false, experienceBranch: "research/amsterdam", sourceUrl: "https://github.com/Itakello/PhysIQ", year: "2025" };

test("research selection resolves the same story through project and legacy experience links", () => {
  assert.deepEqual(journeySelection([project], [experience], "physiq", null), { project, experience });
  assert.deepEqual(journeySelection([project], [experience], null, "amsterdam"), { project, experience });
  assert.equal(researchExperience(project, [experience]), experience);
});

test("publication outages retain the experience and absent experiences retain projects", () => {
  assert.deepEqual(journeySelection([], [experience], null, "amsterdam"), { experience, project: undefined });
  assert.deepEqual(journeySelection([project], [], "physiq", null), { project, experience: undefined });
});

test("only research branches combine projects with experiences", () => {
  assert.equal(researchBranch({ ...project, experienceBranch: "research/mobs-fbk", sourceUrl: "https://github.com/mobs-fbk/llm_interaction_simulator" }), "research/mobs-fbk");
  assert.equal(researchBranch({ ...project, experienceBranch: "education/trento-bachelor", sourceUrl: "https://github.com/Itakello/Plantalot" }), undefined);
  assert.equal(researchExperience({ ...project, experienceBranch: undefined, sourceUrl: "https://github.com/example/PhysIQ" }, [experience]), undefined);
  assert.equal(journeySelection([project], [experience], null, "unknown").project, undefined);
});

test("degree stories list their projects and research while each project links back to its origin", () => {
  const master = { ...experience, branchName: "education/trento-master", role: "Master’s in AI" };
  const bachelor = { ...experience, branchName: "education/trento-bachelor" };
  const school = { ...experience, branchName: "education/segato" };
  const fbk = { ...experience, branchName: "research/mobs-fbk", startDate: "2024-05-01", endDate: "2024-07-05" };
  const jobs = [master, bachelor, school, experience, fbk];
  const pruning = { ...project, id: "pruning", experienceBranch: "education/trento-master", sourceUrl: "https://github.com/Itakello/prune_on_tom" };
  const lecture = { ...project, id: "lecture", year: "2023", experienceBranch: "education/trento-master", sourceUrl: "https://github.com/Itakello/Lecture_summarizer" };
  const simulator = { ...project, id: "simulator", experienceBranch: "research/mobs-fbk", sourceUrl: "https://github.com/mobs-fbk/llm_interaction_simulator" };
  const plantalot = { ...project, id: "plantalot", experienceBranch: "education/trento-bachelor", sourceUrl: "https://github.com/Itakello/Plantalot" };
  const nevegapp = { ...project, id: "nevegapp", experienceBranch: "education/segato", sourceUrl: "https://github.com/DavideBerga/Nevegapp" };
  const coVoyager = { ...project, id: "co-voyager", year: "2024", timelineDate: "2024-07-08", experienceBranch: "education/trento-master" };
  const rec = { ...project, id: "rec", year: "2024", timelineDate: "2024-07-04", experienceBranch: "education/trento-master" };
  const projects = [simulator, lecture, project, pruning, plantalot, nevegapp, rec, coVoyager];
  const links = journeyRelations(experienceProjects(master, jobs, projects), [], jobs);
  assert.deepEqual(links.map(link => "project" in link && link.project), [pruning, project, coVoyager, rec, simulator, lecture]);
  assert.deepEqual(experienceProjects(bachelor, jobs, projects), [plantalot]);
  assert.deepEqual(experienceProjects(school, jobs, projects), [nevegapp]);
  assert.deepEqual(experienceProjects(experience, jobs, projects), []);
  assert.equal(projectOriginExperience(project, jobs), master);
  assert.equal(projectOriginExperience(simulator, jobs), master);
  assert.equal(projectOriginExperience(plantalot, jobs), bachelor);
  assert.equal(projectExperience(pruning, jobs), master);
  assert.equal(projectExperience({ ...project, experienceBranch: "education/trento-master", sourceUrl: "https://github.com/Itakello/REC" }, jobs), master);
  assert.equal(projectBranch(nevegapp), "education/segato");
  assert.equal(projectOriginExperience(project, [experience]), undefined);
  assert.equal(projectOriginExperience(project, [master, { ...experience, parentBranchName: null }]), undefined);
});

test("new research projects belong to their degrees without creating merged experiences", () => {
  const bachelor = { ...experience, branchName: "education/trento-bachelor" };
  const master = { ...experience, branchName: "education/trento-master" };
  const thesis = { ...project, id: "thesis", slug: "explainable-ai", experienceBranch: "education/trento-bachelor", sourceUrl: undefined };
  const voyager = { ...project, id: "voyager", experienceBranch: "education/trento-master", sourceUrl: "https://github.com/Itakello/Co-voyager" };
  const jobs = [bachelor, master];
  assert.deepEqual(experienceProjects(bachelor, jobs, [thesis, voyager]), [thesis]);
  assert.deepEqual(experienceProjects(master, jobs, [thesis, voyager]), [voyager]);
  assert.equal(projectOriginExperience(thesis, jobs), bachelor);
  assert.equal(projectOriginExperience(voyager, jobs), master);
  assert.equal(researchExperience(thesis, jobs), undefined);
  assert.equal(researchExperience(voyager, jobs), undefined);
});

test("child experiences stay navigable while combined research appears once", () => {
  const master = { ...experience, branchName: "education/trento-master", parentBranchName: null };
  const tutoring = { ...experience, branchName: "work/tutoring" };
  const jobs = [master, experience, tutoring];
  assert.deepEqual(experienceChildren(master, jobs, [project]), [tutoring]);
  assert.deepEqual(experienceChildren(master, jobs, []), [experience, tutoring]);
  assert.deepEqual(experienceChildren(null, jobs, [project]), [master]);
});

test("the personal branch lists direct projects and experiences without pulling in nested or unresolved links", () => {
  const job = { ...experience, branchName: "work/example", parentBranchName: undefined };
  const jobs = [job, experience];
  const website = { ...project, id: "site", year: "2026", experienceBranch: undefined };
  const tool = { ...website, id: "tool", year: "2025" };
  const projects = [tool, project, { ...project, experienceBranch: job.branchName }, website];
  assert.deepEqual(experienceProjects(undefined, jobs, projects), [tool, website]);
  assert.deepEqual(experienceChildren(null, jobs, projects), [job]);
});

test("profile links interleave projects and roles by descending start, with undated entries last", () => {
  const amazon = { ...experience, branchName: "work/amazon", startDate: "2025-10-01", endDate: "2026-11-09" };
  const toolkit = { ...project, experienceBranch: undefined, timelineDate: "2025-07-01" };
  const earlier = { ...amazon, startDate: "2024-01-01", ongoing: true };
  const undated = { ...toolkit, timelineDate: undefined, year: undefined };
  const links = journeyRelations([undated, toolkit], [amazon, earlier], [amazon, earlier]);
  assert.deepEqual(links.map(link => "project" in link ? link.project : link.child), [amazon, toolkit, earlier, undated]);
});
