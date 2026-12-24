import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { WorkExplorer } from "../components/WorkExplorer";

test("Work labels image-only previews neutrally in both languages and keeps research resource labels", () => {
  const item = { id: "gallery", name: "Gallery", description: "Test media", preview: false, previewImages: [{ url: "/work-previews/physiq-puzzles.png", label: "Puzzles" }] };
  for (const [locale, media, research] of [["en", "Media preview", "Research &amp; materials"], ["it", "Anteprima multimediale", "Ricerca e materiali"]] as const) {
    const render = (resources = {}) => renderToStaticMarkup(createElement(WorkExplorer, { locale, items: [{ ...item, ...resources }], stackCatalog: { status: "ready", entries: [], message: null } }));
    assert.match(render(), new RegExp(`<section aria-label="${media}"`));
    assert.match(render({ previewImages: undefined, screenshotPages: [{ url: "https://example.com", label: "Homepage", screenshots: { desktop: "/desktop.png", mobile: "/mobile.png" } }] }), new RegExp(`<section aria-label="${media}"`));
    assert.doesNotMatch(render(), new RegExp(`<section aria-label="${research}"`));
    for (const resources of [{ paperUrl: "https://example.com/paper.pdf" }, { slidesUrl: "https://example.com/slides.pdf" }]) {
      const gallery = render(resources);
      assert.match(gallery, new RegExp(`<section aria-label="${research}"`));
      assert.match(gallery, /<span>Media<\/span>/);
      const video = render({ ...resources, previewImages: [{ url: "/demo.mp4", label: "Demo" }] });
      assert.match(video, /<span>Media<\/span>/);
    }
  }
});

test("The REC strip keeps all six panels in order with localized captions", () => {
  const url = "https://raw.githubusercontent.com/Itakello/REC/e27712394540e48d2dd52c2ea51d29e089112f21/samples/highlighting_modalities_sample.jpg";
  const item = { id: "rec", name: "REC", description: "Visual grounding", preview: false, previewImages: [{ url, label: "CLIP" }] };
  for (const locale of ["en", "it"] as const) {
    const html = renderToStaticMarkup(createElement(WorkExplorer, { locale, items: [item], stackCatalog: { status: "ready", entries: [], message: null } }));
    const captions = Array.from(html.matchAll(/<figcaption[^>]*>([^<]+)<\/figcaption>/g), match => match[1]);
    assert.deepEqual(captions, locale === "it"
      ? ["Originale", "Sfocatura", "Ellisse", "Ritaglio", "Oscuramento", "Rettangolo"]
      : ["Original", "Blur", "Ellipse", "Crop", "Blackout", "Rectangle"]);
  }
});

test("An unrelated image with the same filename uses the ordinary photo preview", () => {
  const url = "https://raw.githubusercontent.com/example/other-project/main/samples/highlighting_modalities_sample.jpg";
  const html = renderToStaticMarkup(createElement(WorkExplorer, { locale: "en", items: [{ id: "other", name: "Other", description: "Test media", preview: false, previewImages: [{ url, label: "Other image" }] }], stackCatalog: { status: "ready", entries: [], message: null } }));
  assert.doesNotMatch(html, /<figcaption/);
  assert.match(html, /<img[^>]*src="https:\/\/raw\.githubusercontent\.com\/example\/other-project\/main\/samples\/highlighting_modalities_sample\.jpg"/);
});

test("gallery labels reserve the middle dot for the counter in both languages", () => {
  for (const [locale, title] of [["en", "Simulation"], ["it", "Simulazione"]] as const) {
    const label = title + " · Extra · Detail";
    const pages = ["/one.png", "/two.png"];
    for (const gallery of [
      { previewImages: pages.map(url => ({ url, label })) },
      { screenshotPages: pages.map(url => ({ url, label, screenshots: { desktop: url, mobile: url } })) },
    ]) {
      const item = { id: "gallery", name: "Gallery", description: "Test", preview: false, ...gallery };
      const html = renderToStaticMarkup(createElement(WorkExplorer, { locale, items: [item], stackCatalog: { status: "ready", entries: [], message: null } }));
      assert.ok(html.includes(`class="gallery-label" title="${title}">${title}</span>`));
      assert.ok(html.includes("· 1 / 2"));
    }
  }
});


test("image download follows the displayed asset and has localized accessible labels", () => {
  for (const [locale, label] of [["it", "Scarica immagine"], ["en", "Download image"]] as const) {
    for (const url of ["/work-previews/survey.png", "https://raw.githubusercontent.com/example/project/main/result.png"]) {
      const item = { id: "images", name: "Research", description: "Test", preview: false, previewImages: [{ url, label: "Results" }] };
      const html = renderToStaticMarkup(createElement(WorkExplorer, { locale, items: [item], stackCatalog: { status: "ready", entries: [], message: null } }));
      assert.ok(html.includes(`data-download-url="${url}"`));
      assert.ok(html.includes(`aria-label="${label} · Research · Results"`));
    }
  }
});

test("conversations and videos are not offered as image downloads", () => {
  for (const url of ["/work-previews/llm-persuasion.json", "/work-previews/physiq-simulation.mp4"]) {
    const item = { id: "media", name: "Research", description: "Test", preview: false, previewImages: [{ url, label: "Example" }] };
    const html = renderToStaticMarkup(createElement(WorkExplorer, { locale: "en", items: [item], stackCatalog: { status: "ready", entries: [], message: null } }));
    assert.ok(!html.includes("data-download-url="));
  }
});
