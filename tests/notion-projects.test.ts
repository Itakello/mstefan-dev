import assert from "node:assert/strict";
import test from "node:test";

import { parsePublicationProjectRows, parseNotionProjectInventoryPage, parseNotionProjectPage } from "../lib/notion";
import { findMissingInventoryRepositories } from "../lib/projectInventory";
import { loadPublicProjects, selectPublicProjectLocale } from "../lib/publicProjects";
import { workItemsFromProjects } from "../lib/websiteShowcase";

function page(overrides: Record<string, unknown> = {}) {
  return {
    id: "project-1",
    properties: {
      Name: { title: [{ plain_text: "Bilingual project" }] },
      Status: { status: { name: "Added" } },
      Summary: { rich_text: [{ plain_text: "English long summary." }] },
      "Summary IT": { rich_text: [{ plain_text: "Riepilogo lungo italiano." }] },
      "Short summary": { rich_text: [{ plain_text: "English short." }] },
      "Short summary IT": { rich_text: [{ plain_text: "Italiano breve." }] },
      URL: { url: "https://github.com/Itakello/bilingual-project" },
      Tags: { multi_select: [{ name: "TypeScript" }] },
    },
    ...overrides,
  };
}

test("parses only Added Notion projects with both nonblank long summaries", () => {
  const parsed = parseNotionProjectPage(page());
  const properties = page().properties;

  assert.deepEqual(parsed?.copy, {
    en: { summary: "English long summary.", shortSummary: "English short." },
    it: { summary: "Riepilogo lungo italiano.", shortSummary: "Italiano breve." },
  });
  assert.equal(parseNotionProjectPage(page({
    properties: { ...properties, Status: { status: { name: "To Add" } } },
  })), null);
  assert.equal(parseNotionProjectPage(page({
    properties: { ...properties, Status: { status: null } },
  })), null);
  assert.equal(parseNotionProjectPage(page({
    properties: { ...properties, Summary: { rich_text: [{ plain_text: "  " }] } },
  })), null);
  assert.equal(parseNotionProjectPage(page({
    properties: { ...properties, "Summary IT": { rich_text: [] } },
  })), null);
  assert.equal(parseNotionProjectPage(page({
    properties: { ...properties, Name: { title: [] } },
  })), null);
});

test("keeps short summaries optional without synthesizing either locale", () => {
  const parsed = parseNotionProjectPage(page({
    properties: {
      ...page().properties,
      "Short summary": { rich_text: [] },
      "Short summary IT": { rich_text: [{ plain_text: "   " }] },
    },
  }));

  assert.deepEqual(parsed?.copy, {
    en: { summary: "English long summary." },
    it: { summary: "Riepilogo lungo italiano." },
  });
});

test("projects keep an authored timeline date through publication", () => {
  const project = parseNotionProjectPage(page({ properties: {
    ...page().properties, Year: { number: 2024 }, "Timeline date": { type: "date", date: { start: "2024-07-08", end: null } },
  } }));
  assert.ok(project);
  for (const locale of ["en", "it"] as const) {
    assert.equal(workItemsFromProjects([selectPublicProjectLocale(project, locale)])[0].timelineDate, "2024-07-08");
  }
});

test("projects are projected with only the requested locale and no cross-language fallback", () => {
  const project = parseNotionProjectPage(page({
    properties: {
      ...page().properties,
      "Short summary IT": { rich_text: [] },
    },
  }));
  assert.ok(project);

  assert.deepEqual(selectPublicProjectLocale(project, "en"), {
    title: "Bilingual project",
    summary: "English long summary.",
    shortSummary: "English short.",
    url: "https://github.com/Itakello/bilingual-project",
    tags: ["TypeScript"],
  });
  assert.deepEqual(selectPublicProjectLocale(project, "it"), {
    title: "Bilingual project",
    summary: "Riepilogo lungo italiano.",
    url: "https://github.com/Itakello/bilingual-project",
    tags: ["TypeScript"],
  });
});

test("preserves the Notion year for a project without GitHub enrichment", async () => {
  const notionProject = parseNotionProjectPage(page({
    properties: {
      ...page().properties,
      Year: { number: 2023 },
      URL: { url: "https://example.com/project" },
    },
  }));
  assert.ok(notionProject);

  const loaded = await loadPublicProjects("en", {
    fetchProjects: async () => [notionProject],
    fetchRepos: async () => [],
    vercelEnv: "production",
  });

  assert.deepEqual(loaded.orderedYears, ["2023"]);
  assert.equal(loaded.projects[0].year, "2023");
});

test("keeps incomplete existing rows in the discovery inventory but out of publication", () => {
  const incomplete = page({
    properties: {
      ...page().properties,
      "Summary IT": { rich_text: [] },
    },
  });

  assert.equal(parseNotionProjectPage(incomplete), null);
  assert.deepEqual(parseNotionProjectInventoryPage(incomplete), {
    title: "Bilingual project",
    url: "https://github.com/Itakello/bilingual-project",
    status: "Added",
  });
  assert.deepEqual(
    findMissingInventoryRepositories(
      [parseNotionProjectInventoryPage(incomplete)!],
      [{
        name: "bilingual-project",
        html_url: "https://github.com/Itakello/bilingual-project",
        description: "Existing incomplete Notion row.",
        language: "TypeScript",
        archived: false,
        fork: false,
        pushed_at: "2026-08-17T00:00:00Z",
      }],
      "Itakello",
    ),
    [],
  );
});

test("fails closed when an Added publication query contains an incomplete row", async () => {
  const incomplete = page({
    properties: {
      ...page().properties,
      "Summary IT": { rich_text: [] },
    },
  });

  assert.throws(
    () => parsePublicationProjectRows([page(), incomplete]),
    /Invalid public project publication record/,
  );

  const loaded = await loadPublicProjects("it", {
    fetchProjects: async () => parsePublicationProjectRows([page(), incomplete]),
    fetchRepos: async () => [],
  });
  assert.deepEqual(loaded.publication, {
    status: "error",
    projects: [],
    message: "error",
  });
});

test("keeps To Add rows in discovery inventory without making them public", () => {
  const toAdd = page({
    properties: {
      ...page().properties,
      Status: { status: { name: "To Add" } },
      Summary: { rich_text: [] },
      "Summary IT": { rich_text: [] },
    },
  });

  assert.equal(parseNotionProjectPage(toAdd), null);
  assert.equal(parseNotionProjectInventoryPage(toAdd)?.status, "To Add");
});

test("keeps URL identity in inventory even when the Notion title is malformed", () => {
  const inventory = parseNotionProjectInventoryPage(page({
    properties: {
      ...page().properties,
      Name: { title: [] },
      "Summary IT": { rich_text: [] },
    },
  }));

  assert.deepEqual(inventory, {
    url: "https://github.com/Itakello/bilingual-project",
    status: "Added",
  });
});

test("keeps Notion-approved publication when GitHub enrichment is unavailable", async () => {
  const loaded = await loadPublicProjects("it", {
    fetchProjects: async () => [parseNotionProjectPage(page())!],
    fetchRepos: async () => null,
  });

  assert.equal(loaded.publication.status, "ready");
  assert.deepEqual(loaded.projects.map((project) => project.title), ["Bilingual project"]);
  assert.equal(loaded.projects[0].summary, "Riepilogo lungo italiano.");
});

test("keeps Notion-approved publication when GitHub enrichment throws", async () => {
  const loaded = await loadPublicProjects("it", {
    fetchProjects: async () => [parseNotionProjectPage(page())!],
    fetchRepos: async () => { throw new Error("GitHub unavailable"); },
  });

  assert.equal(loaded.publication.status, "ready");
  assert.deepEqual(loaded.projects.map((project) => project.title), ["Bilingual project"]);
});

test("permits production publication without GitHub enrichment", async () => {
  const loaded = await loadPublicProjects("en", {
    fetchProjects: async () => [parseNotionProjectPage(page())!],
    fetchRepos: async () => null,
    vercelEnv: "production",
  });

  assert.equal(loaded.publication.status, "ready");
  assert.deepEqual(loaded.projects.map((project) => project.title), ["Bilingual project"]);
});

test("permits production publication with malformed GitHub enrichment", async () => {
  const loaded = await loadPublicProjects("en", {
    fetchProjects: async () => [parseNotionProjectPage(page())!],
    fetchRepos: async () => ({ message: "unexpected 200 body" }) as never,
    vercelEnv: "production",
  });

  assert.equal(loaded.publication.status, "ready");
  assert.deepEqual(loaded.projects.map((project) => project.title), ["Bilingual project"]);
});

test("does not wait indefinitely for stalled GitHub enrichment", { timeout: 5_000 }, async () => {
  const loaded = await loadPublicProjects("en", {
    fetchProjects: async () => [parseNotionProjectPage(page())!],
    fetchRepos: async () => new Promise<never>(() => {}),
    vercelEnv: "production",
  });

  assert.equal(loaded.publication.status, "ready");
  assert.deepEqual(loaded.projects.map((project) => project.title), ["Bilingual project"]);
});

test("blocks production regeneration when the Notion Projects source is unavailable", async () => {
  await assert.rejects(
    loadPublicProjects("en", {
      fetchProjects: async () => null,
      fetchRepos: async () => [],
      vercelEnv: "production",
    }),
    /Cannot publish without valid Notion Projects data/,
  );
});

test("uses an existing title-only inventory row to prevent a duplicate proposal", () => {
  assert.deepEqual(
    findMissingInventoryRepositories(
      [{ title: "bilingual-project", status: "To Add" }],
      [{
        name: "bilingual-project",
        html_url: "https://github.com/Itakello/bilingual-project",
        description: "Already queued.",
        language: "TypeScript",
        archived: false,
        fork: false,
        pushed_at: "2026-08-17T00:00:00Z",
      }],
      "Itakello",
    ),
    [],
  );
});

test("treats a harmless trailing slash as the same canonical repository URL", () => {
  assert.deepEqual(
    findMissingInventoryRepositories(
      [{ url: " https://github.com/Itakello/bilingual-project/ ", status: "Added" }],
      [{
        name: "bilingual-project",
        html_url: "https://github.com/itakello/bilingual-project",
        description: "Already tracked under the canonical URL.",
        language: "TypeScript",
        archived: false,
        fork: false,
        pushed_at: "2026-08-17T00:00:00Z",
      }],
      "Itakello",
    ),
    [],
  );
});

test("does not use a title fallback when inventory has a canonical URL for another repository", () => {
  const missing = findMissingInventoryRepositories(
    [{
      title: "bilingual-project",
      url: "https://github.com/Itakello/different-project",
      status: "Added",
    }],
    [{
      name: "bilingual-project",
      html_url: "https://github.com/Itakello/bilingual-project",
      description: "Not the canonical URL.",
      language: "TypeScript",
      archived: false,
      fork: false,
      pushed_at: "2026-08-17T00:00:00Z",
    }],
    "Itakello",
  );

  assert.deepEqual(missing.map((repo) => repo.url), ["https://github.com/Itakello/bilingual-project"]);
});

test("each locale keeps its own short summary and long summary", () => {
  const project = parseNotionProjectPage(page({
    properties: {
      ...page().properties,
      "Short summary IT": { rich_text: [] },
    },
  }));
  assert.ok(project);

  assert.equal(selectPublicProjectLocale(project, "en").shortSummary, "English short.");
  assert.equal(selectPublicProjectLocale(project, "it").shortSummary, undefined);
  assert.equal(selectPublicProjectLocale(project, "it").summary, "Riepilogo lungo italiano.");
});


test("website URLs are optional and malformed property shapes fail closed", () => {
  assert.equal(parseNotionProjectPage(page())?.websiteUrl, undefined);
  for (const value of [null, "", "   "]) {
    const row = page({ properties: { ...page().properties, "Website URL": { type: "url", url: value } } });
    assert.equal(parseNotionProjectPage(row)?.websiteUrl, undefined);
  }
  for (const value of ["wrong-shape", { type: "rich_text", rich_text: [] }, { type: "url", url: 42 }]) {
    assert.equal(parseNotionProjectPage(page({ properties: { ...page().properties, "Website URL": value } })), null);
  }
});


test("research resources remain optional, secure and localized through publication", () => {
  const properties = { ...page().properties,
    "Paper URL": { type: "url", url: "https://example.com/paper.pdf" },
    "Slides URL": { type: "url", url: "https://example.com/slides.pdf" },
    Publication: { rich_text: [{ plain_text: "Coauthor · Published in TMLR" }] },
    "Publication IT": { rich_text: [{ plain_text: "Coautore · Pubblicato su TMLR" }] },
  };
  const project = parseNotionProjectPage(page({ properties }));
  assert.ok(project);
  const english = selectPublicProjectLocale(project, "en");
  assert.equal(english.paperUrl, "https://example.com/paper.pdf");
  assert.equal(english.slidesUrl, "https://example.com/slides.pdf");
  assert.equal(english.publication, "Coauthor · Published in TMLR");
  assert.equal(selectPublicProjectLocale(project, "it").publication, "Coautore · Pubblicato su TMLR");
  for (const property of ["Paper URL", "Slides URL"]) {
    for (const url of ["", "   ", null]) {
      const blank = parseNotionProjectPage(page({ properties: { ...properties, [property]: { type: "url", url } } }));
      assert.ok(blank);
      assert.equal(property === "Paper URL" ? blank.paperUrl : blank.slidesUrl, undefined);
    }
  }
  for (const url of ["javascript:alert(1)", "http://example.com/paper", "https://user:password@example.com/paper", "invalid"]) {
    assert.equal(parseNotionProjectPage(page({ properties: { ...properties, "Paper URL": { type: "url", url } } })), null);
  }
});

test("publication credits reject wrong property types while allowing blank rich text", () => {
  for (const property of ["Publication", "Publication IT"]) {
    for (const value of [{ type: "url", url: "https://example.com" }, { type: "rich_text", rich_text: null }, null]) {
      const invalid = page({ properties: { ...page().properties, [property]: value } });
      assert.equal(parseNotionProjectPage(invalid), null);
    }
    const blank = page({ properties: { ...page().properties, [property]: { type: "rich_text", rich_text: [] } } });
    assert.ok(parseNotionProjectPage(blank));
  }
});

test("project types use the four authored values and remain optional", () => {
  for (const type of ["Website", "App", "Tool", "Research"] as const) {
    const project = parseNotionProjectPage(page({ properties: { ...page().properties, Type: { type: "select", select: { name: type } } } }));
    assert.ok(project);
    assert.equal(selectPublicProjectLocale(project, "en").type, type);

  }
  const blank = parseNotionProjectPage(page({ properties: { ...page().properties, Type: { type: "select", select: null } } }));
  assert.ok(blank);
  assert.equal(blank.type, undefined);
  for (const value of [null, { type: "rich_text", rich_text: [] }, { type: "select", select: { name: "Other" } }, { type: "select", select: {} }, { select: { name: "Website" } }, { type: null, select: { name: "Website" } }]) {
    assert.equal(parseNotionProjectPage(page({ properties: { ...page().properties, Type: value } })), null);
  }
});

test("captioned image, conversation and video previews pass from Notion to the selected locale and gallery", async () => {
  const images = [{ url: "/work-previews/puzzle.mp4", label: "Simulation", labelIT: "Simulazione" },
    { url: "/work-previews/puzzle.png", label: "Puzzle", labelIT: "Puzzle fisico" },
    { url: "/work-previews/llm-escape.json", label: "Escape", labelIT: "Evasione" },
    { url: "https://raw.githubusercontent.com/Itakello/PhysIQ/master/plot.png", label: "Results", labelIT: "Risultati" }];
  const parsed = parseNotionProjectPage(page({ properties: { ...page().properties,
    "Preview images": { type: "rich_text", rich_text: [{ plain_text: JSON.stringify(images) }] },
  } }));
  assert.ok(parsed);
  assert.deepEqual(selectPublicProjectLocale(parsed, "it").previewImages,
    images.map(image => ({ url: image.url, label: image.labelIT })));
  const { workItemsFromProjects } = await import("../lib/websiteShowcase");
  assert.deepEqual(workItemsFromProjects([selectPublicProjectLocale(parsed, "en")])[0].previewImages,
    images.map(image => ({ url: image.url, label: image.label })));
});

test("malformed or untrusted preview images reject the entire publication", () => {
  const image = { url: "/work-previews/puzzle.png", label: "Puzzle", labelIT: "Puzzle" };
  for (const value of ["not JSON", {}, [null], [{ ...image, labelIT: " " }],
    [{ ...image, url: "/work-previews/unknown.json" }], [{ ...image, url: "/work-previews/../secret.png" }], [{ ...image, url: "/work-previews/../secret.mp4" }], [{ ...image, url: "//evil.example/image.png" }],
    [{ ...image, url: "https://raw.githubusercontent.com.evil.test/image.png" }],
    [{ ...image, url: "https://user:password@raw.githubusercontent.com/owner/repo/image.png" }],
    [{ ...image, url: "http://raw.githubusercontent.com/owner/repo/image.png" }],
    [image, image], Array.from({ length: 11 }, (_, i) => ({ ...image, url: `/work-previews/puzzle-${i}.png` }))]) {
    const row = page({ properties: { ...page().properties,
      "Preview images": { type: "rich_text", rich_text: [{ plain_text: typeof value === "string" ? value : JSON.stringify(value) }] },
    } });
    assert.equal(parseNotionProjectPage(row), null);
    assert.throws(() => parsePublicationProjectRows([page(), row]), /Invalid public project/);
  }
  assert.ok(parseNotionProjectPage(page({ properties: { ...page().properties,
    "Preview images": { type: "rich_text", rich_text: [] },
  } })));
});

test("self-hosted slide previews share one Notion reference across languages and fail closed", () => {
  const properties = { ...page().properties,
    "Slides URL": { type: "url", url: "https://example.com/deck.pptx" },
    "Slides preview URL": { type: "url", url: "https://www.mstefan.dev/presentations/physiq/index.html" },
  };
  const project = parseNotionProjectPage(page({ properties }));
  assert.ok(project);
  for (const locale of ["en", "it"] as const) {
    assert.equal(selectPublicProjectLocale(project, locale).slidesPreviewUrl, "/presentations/physiq/index.html");
  }
  for (const url of [null, "", "   "]) {
    assert.equal(parseNotionProjectPage(page({ properties: { ...properties, "Slides preview URL": { type: "url", url } } }))?.slidesPreviewUrl, undefined);
  }
  for (const value of [{ type: "url", url: "https://evil.example/deck.html" }, { type: "url", url: 42 }, { type: "rich_text", rich_text: [] }, null]) {
    assert.equal(parseNotionProjectPage(page({ properties: { ...properties, "Slides preview URL": value } })), null);
  }
  assert.equal(parseNotionProjectPage(page({ properties: { ...properties, "Slides URL": { type: "url", url: null } } })), null);
});

test("publication and localized article links come from validated Notion properties", () => {
  const properties = page().properties;
  const links = {
    "Publication URL": { type: "url", url: "https://openreview.net/forum?id=example" },
    "Article URL": { type: "url", url: "https://example.com/en/article" },
    "Article URL IT": { type: "url", url: "https://example.com/it/article" },
  };
  const parsed = parseNotionProjectPage(page({ properties: { ...properties, ...links } }));
  assert.ok(parsed);
  assert.equal(selectPublicProjectLocale(parsed, "en").articleUrl, links["Article URL"].url);
  assert.equal(selectPublicProjectLocale(parsed, "it").articleUrl, links["Article URL IT"].url);
  assert.equal(selectPublicProjectLocale(parsed, "it").publicationUrl, links["Publication URL"].url);
  for (const key of Object.keys(links)) {
    assert.equal(parseNotionProjectPage(page({ properties: { ...properties, [key]: { type: "url", url: "javascript:alert(1)" } } })), null);
  }
});
