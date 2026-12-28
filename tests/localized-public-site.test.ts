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
  assert.equal(italian.eyebrow, "Sviluppatore software");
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
  assert.match(header, /md:hidden/);
  assert.match(header, /md:flex/);
  assert.match(header, /LanguageSelector/);
});

test("robots and the sitemap index point to the public project sitemap", async () => {
  assert.match(await source("public/robots.txt"), /Sitemap: https:\/\/www\.mstefan\.dev\/sitemap\.xml/);
  assert.ok((await source("public/sitemap.xml")).includes("<loc>https://www.mstefan.dev/sitemap-0.xml</loc>"));
});
