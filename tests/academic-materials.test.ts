import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { workItemsFromProjects } from "../lib/websiteShowcase";
import { AcademicMaterials, projectMaterialsScope } from "../components/AcademicMaterials";

test("each academic file is linked once under its owner in both languages", () => {
  for (const locale of ["it", "en"] as const) {
    const links: string[] = [];
    const files: string[] = [];
    for (const folder of readdirSync("public/academic")) {
      const scope = folder.startsWith("trento-") ? "education/" + folder : folder;
      const html = renderToStaticMarkup(createElement(AcademicMaterials, { scope, locale }));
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
