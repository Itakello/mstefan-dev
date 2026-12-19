import AboutPage from "../about/page";
export { generateMetadata } from "../about/page";
import { journeyProjects } from "@/lib/journeyProjects";
import { permanentRedirect, notFound } from "next/navigation";
import { isSupportedLocale } from "@/lib/i18n/routing";

export default async function ProjectsPage({ params, searchParams }: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale } = await params;
  if (!isSupportedLocale(locale)) notFound();
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    for (const entry of Array.isArray(value) ? value : value === undefined ? [] : [value]) query.append(key, entry);
  }
  const requested = query.get("project");
  if (requested) {
    const { items } = await journeyProjects(locale);
    const selected = items.find(item => item.slug === requested)
      ?? items.find(item => item.id === requested || item.name === requested);
    if (selected?.slug && selected.slug !== requested) query.set("project", selected.slug);
  }
  if (query.size) permanentRedirect(`/${locale}/about?${query}`);
  return <AboutPage params={params} searchParams={Promise.resolve({})} />;
}
