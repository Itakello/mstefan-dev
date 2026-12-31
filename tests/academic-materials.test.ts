import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { workItemsFromProjects } from "../lib/websiteShowcase";
import { AcademicMaterials, projectAcademicDocumentUrls, projectMaterialsScope } from "../components/AcademicMaterials";

test("each academic file is linked once under its owner in both languages", () => {
  for (const locale of ["it", "en"] as const) {
    const links: string[] = [];
    const files: string[] = [];
    for (const folder of readdirSync("public/academic")) {
      const scope = folder.startsWith("trento-") ? "education/" + folder : folder;
      const html = renderToStaticMarkup(createElement(AcademicMaterials, { scope, locale }));
      for (const [, attrs, label] of html.matchAll(/<a ([^>]+)>([^<]+)<\/a>/g)) {
        const name = attrs.match(/aria-label="([^"]+)"/)?.[1] ?? "";
        assert.ok(name.startsWith(label), name);
      }
      links.push(...Array.from(html.matchAll(/href="([^"]+)"/g), match => match[1]));
      const directory = "/academic/" + folder + "/";
      files.push(...readdirSync("public" + directory).map(name => directory + name));
    }
    assert.deepEqual(links.sort(), files.sort());
    const master = renderToStaticMarkup(createElement(AcademicMaterials, { scope: "education/trento-master", locale }));
    const simulator = renderToStaticMarkup(createElement(AcademicMaterials, { scope: "llm-simulator", locale }));
    assert.ok(!master.includes("prison-experiment.pdf"));
    assert.ok(simulator.includes("prison-experiment.pdf"));
  }
});

test("project downloads follow the repository even if the display name changes", () => {
  const items = workItemsFromProjects([
    ...["LLM Simulator", "LLM Interaction Simulator"].map(title => ({
      title, summary: "", url: "https://github.com/mobs-fbk/llm_interaction_simulator",
    })),
    { title: "PhysIQ", summary: "", url: "https://github.com/Itakello/PhysIQ" },
    { title: "PhysIQ", summary: "", url: "https://github.com/example/other" },
  ]);
  assert.deepEqual(items.map(item => projectMaterialsScope(item.sourceUrl)),
    ["llm-simulator", "llm-simulator", "physiq", undefined]);
});

test("new research details retain their complete degree materials in both languages", () => {
  for (const locale of ["it", "en"] as const) {
    for (const [scope, folder, files] of [
      ["explainable-ai", "trento-bachelor", ["bachelor-thesis.pdf", "bachelor.pdf", "bachelor.pptx"]],
      ["co-voyager", "trento-master", ["co-voyager-report.pdf", "co-voyager.pdf", "co-voyager.pptx"]],
    ] as const) {
      const detail = renderToStaticMarkup(createElement(AcademicMaterials, { scope, locale }));
      const degree = renderToStaticMarkup(createElement(AcademicMaterials, { scope: `education/${folder}`, locale }));
      const urls = Array.from(detail.matchAll(/href="([^"]+)"/g), match => match[1]);
      assert.deepEqual(urls, files.map(file => `/academic/${folder}/${file}`));
      assert.deepEqual(projectAcademicDocumentUrls(scope), urls.map(url => `https://www.mstefan.dev${url}`));
      assert.ok(!projectAcademicDocumentUrls(scope)?.includes("https://example.com/new-report.pdf"));
      assert.equal(new Set(urls).size, urls.length);
      for (const url of urls) assert.ok(degree.includes(url));
    }
  }
  assert.equal(projectMaterialsScope(undefined, "explainable-ai"), "explainable-ai");
  assert.equal(projectMaterialsScope("https://github.com/Itakello/Co-voyager", "renamed"), "co-voyager");
});
