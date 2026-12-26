import { getServerSideSitemap } from "next-sitemap";
import { supportedLocales } from "@/lib/i18n/config";
import { siteUrl } from "@/lib/i18n/metadata";
import { fetchProjectsFromPayload } from "@/lib/payloadPortfolio";

export async function GET() {
  const projects = await fetchProjectsFromPayload();
  const paths = ["", "/about", "/activity", ...projects.flatMap(({ slug }) =>
    slug ? [`/about?project=${encodeURIComponent(slug)}`] : [],
  )];
  return getServerSideSitemap(supportedLocales.flatMap(locale =>
    paths.map(path => ({ loc: `${siteUrl}/${locale}${path}` })),
  ));
}
