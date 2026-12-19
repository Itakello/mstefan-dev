import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { getCopy } from "../lib/i18n/copy";
import { getLocalizedMetadata } from "../lib/i18n/metadata";

const root = process.cwd();

async function source(file: string) {
  return readFile(path.join(root, file), "utf8");
}

test("localized public routes expose the supported public and disclosure paths", async () => {
  const layout = await source("app/[locale]/layout.tsx");

  assert.match(layout, /generateStaticParams/);
  assert.match(layout, /supportedLocales\.map/);
  for (const route of [
    "app/[locale]/page.tsx",
    "app/[locale]/projects/page.tsx",
    "app/[locale]/websites/page.tsx",
    "app/[locale]/about/page.tsx",
    "app/[locale]/mail-rules/page.tsx",
    "app/[locale]/mail-rules/privacy/page.tsx",
  ]) {
    assert.match(await source(route), /params: Promise<\{ locale: string \}>/);
  }

  for (const disclosureRoute of [
    "app/[locale]/mail-rules/page.tsx",
    "app/[locale]/mail-rules/privacy/page.tsx",
  ]) {
    assert.match(
      await source(disclosureRoute),
      /robots: \{ index: false, follow: false \}/,
    );
  }
});

test("public copy and metadata are locale-aware", () => {
  const english = getCopy("en").home;
  const italian = getCopy("it").home;
  assert.equal(english.eyebrow, "Software Engineer");
  assert.equal(italian.eyebrow, "Software Engineer");
  assert.equal(english.title, "Tell me about the problem. Let's figure out the solution together.");
  assert.equal(italian.title, "Raccontami il problema. Alla soluzione ci pensiamo insieme.");
  assert.notEqual(english.introduction, italian.introduction);
  for (const locale of ["en", "it"] as const) {
    for (const page of ["home", "projects", "about"] as const) {
      const metadata = getLocalizedMetadata(locale, page);
      const pathname = page === "home" ? "" : page === "projects" ? "/projects" : "/about";
      assert.equal(metadata.openGraph?.locale, locale === "it" ? "it_IT" : "en_US");
      assert.equal(metadata.alternates?.canonical, `/${locale}${pathname}`);
      assert.deepEqual(metadata.alternates?.languages, { en: `/en${pathname}`, it: `/it${pathname}` });
      assert.equal(metadata.description, getCopy(locale).metadata[page].description);
    }
  }
});

test("the proxy persists explicit locales and redirects unprefixed public paths", async () => {
  const proxy = await source("proxy.ts");

  assert.match(proxy, /export function proxy/);
  assert.match(proxy, /site-locale/);
  assert.match(proxy, /buildLocaleRedirectURL/);
  assert.match(proxy, /NextResponse\.redirect/);
});

test("the D1 selector and M2 header use inline SVG flags without emoji", async () => {
  const selector = await source("components/LanguageSelector.tsx");
  const header = await source("components/Header.tsx");

  assert.match(selector, /<svg/);
  assert.match(selector, /role="menuitemradio"/);
  assert.match(selector, /document\.cookie/);
  assert.doesNotMatch(selector, /🇮🇹|🇬🇧/u);
  assert.match(header, /sm:hidden/);
  assert.match(header, /LanguageSelector/);
});

test("sitemap adds localized canonicals and excludes legacy public paths", async () => {
  const config = await source("next-sitemap.config.mjs");
  const sitemap = await source("public/sitemap-0.xml");

  for (const localePath of [
    "/en",
    "/en/about",
    "/it",
    "/it/about",
  ]) {
    assert.ok(config.includes(localePath));
    assert.ok(sitemap.includes(`mstefan.dev${localePath}`));
  }
  assert.doesNotMatch(sitemap, /mstefan\.dev\/(?:en|it)\/(?:websites|projects)/);
  assert.doesNotMatch(sitemap, /mstefan\.dev\/(?:about|projects|websites)(?:<|\/)/);
});
