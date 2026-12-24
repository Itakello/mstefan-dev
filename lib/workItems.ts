import type { Locale } from "@/lib/i18n/config";
import { getCopy } from "@/lib/i18n/copy";
import { websiteScreenshotPaths } from "@/lib/websiteScreenshots";
import { type ShowcaseWebsite, websitePreviewTargets } from "@/lib/websiteShowcase";

/** Resolves website screenshot pages for Work items; published builds read them from the preview host. */
export function withScreenshotPages(items: readonly ShowcaseWebsite[], locale: Locale, published: boolean): ShowcaseWebsite[] {
  const copy = getCopy(locale);
  const pageLabels: Record<string, string> = { "/projects": copy.nav.projects, "/about": copy.nav.about, "/karakal": "The Karakal Times", "/yoga": "The Yoga Times" };
  return items.map(item => {
    if (item.paperUrl?.startsWith("https://www.mstefan.dev/academic/")) {
      item = { ...item, paperUrl: new URL(item.paperUrl).pathname };
    }
    if (item.slidesUrl?.startsWith("https://www.mstefan.dev/academic/")) {
      item = { ...item, slidesUrl: new URL(item.slidesUrl).pathname };
    }
    return item.preview && item.url
    ? { ...item, screenshotPages: websitePreviewTargets({ websiteUrl: item.url, previewUrls: item.previewUrls }).map((url, index) => {
      const { origin, pathname, search } = new URL(url);
      const path = pathname.replace(/^\/(en|it)(?=\/|$)/, "");
      const label = origin === "https://www.thekarakaltimes.com" && path === "/about"
        ? (locale === "it" ? "Chi sono" : "About")
        : pageLabels[path] || pathname;
      return {
        url, label: (index === 0 ? copy.work.homepage : label) + search,
        screenshots: websiteScreenshotPaths(url, locale, published ? "https://previews.mstefan.dev" : ""),
      };
    }) } : item;
  });
}
