import assert from "node:assert/strict";
import test from "node:test";
import {projectFromPayload, portfolioPreviewFromRows, technologyFromPayload, type PayloadProjectRow} from "../lib/payloadPortfolio";
import {projectStackLabels} from "../lib/stack";

const project: PayloadProjectRow = {title: "Research", summary: {en: "English", it: "Italiano"}, technologies: [
  {technology: {name: "Python", category: "Languages & Markup", iconKey: "logos:python", _status: "published"}},
  {technology: {name: "TypeScript", category: "Languages & Markup", iconKey: "logos:typescript-icon", _status: "published"}},
]};
test("Payload preserves bilingual content and all project languages", () => {
  const parsed = projectFromPayload({ ...project, timelineDate: "2024-07-04" });
  assert.equal(parsed.timelineDate, "2024-07-04");
  assert.equal(projectFromPayload({ ...project, year: "2024" }).timelineDate, undefined);
  assert.equal(parsed.copy.it.summary, "Italiano");
  assert.deepEqual(projectStackLabels(parsed), ["Python", "TypeScript"]);
});
test("unresolved and unpublished technology relations prevent publication", () => {
  assert.throws(() => projectFromPayload({...project, technologies: [{technology: 42}]}), /unresolved/);
  assert.throws(() => projectFromPayload({...project, technologies: [{technology: {...project.technologies![0].technology as object, _status: "draft"} as never}]}), /Unpublished/);
});
test("missing translations and unsafe gallery assets prevent publication", () => {
  assert.throws(() => projectFromPayload({...project, summary: {en: "English"}}), /bilingual/);
  assert.throws(() => projectFromPayload({...project, previewImages: [{url: "https://evil.test/image.png", label: {en: "Image", it: "Immagine"}}]}), /Unsafe gallery/);
  assert.throws(() => projectFromPayload({...project, previewImages: [{url: "/work-previews/physiq-puzzles.png", label: {en: "Image"}}]}), /caption/);
});
test("technology projection requires an approved icon source", () => {
  assert.throws(() => technologyFromPayload({name: "Python", category: "Languages & Markup", iconKey: "javascript:alert(1)"}), /Invalid technology/);
});

test("stored slug and experience branch survive title edits", () => {
  const parsed = projectFromPayload({...project, slug: "stable-link", title: "A new title", experienceBranch: "masters"});
  assert.equal(parsed.slug, "stable-link");
  assert.equal(parsed.experienceBranch, "masters");
});
test("preview isolates an incomplete unrelated draft and renders the selected draft", () => {
  const unrelated = {...project, title: "Unrelated", slug: "unrelated", summary: null, technologies: [{technology: 999}], _status: "draft"};
  const selected = {...project, slug: "selected", previewImages: [{url: "/work-previews/physiq-puzzles.png", label: {en: "Puzzle"}}], summary: {en: "A work in progress"}, _status: "draft", technologies: [{technology: {name: "New library", category: "Libraries", iconKey: "logos:python", _status: "draft"}}]};
  const preview = portfolioPreviewFromRows([unrelated, selected], [], "selected");
  assert.equal(preview.projects.length, 1);
  assert.equal(preview.projects[0].copy.it.summary, "");
  assert.equal(preview.projects[0].previewImages?.[0].label, "Puzzle");
  assert.deepEqual(preview.projects[0].tags, ["New library"]);
  assert.throws(() => projectFromPayload(selected), /bilingual/);
});

test("empty galleries are omitted from the public projection", () => {
  const parsed = projectFromPayload({...project, previewUrls: [], previewImages: []});
  assert.equal(parsed.previewUrls, undefined);
  assert.equal(parsed.previewImages, undefined);
});
