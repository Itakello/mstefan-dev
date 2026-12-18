import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AcademicMaterials } from "../components/AcademicMaterials";

test("each academic file is linked once under its owner in both languages", () => {
  for (const locale of ["it", "en"] as const) {
    for (const folder of readdirSync("public/academic")) {
      const scope = folder.startsWith("trento-") ? "education/" + folder : folder;
      const html = renderToStaticMarkup(createElement(AcademicMaterials, { scope, locale }));
      const links = Array.from(html.matchAll(/href="([^"]+)"/g), match => match[1]);
      const directory = "/academic/" + folder + "/";
      assert.deepEqual(links.sort(), readdirSync("public" + directory).map(name => directory + name).sort());
    }
  }
});
