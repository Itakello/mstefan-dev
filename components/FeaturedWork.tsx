import Link from "next/link";
import { getCopy } from "@/lib/i18n/copy";
import type { Locale } from "@/lib/i18n/config";
import { localizedPath } from "@/lib/i18n/routing";
import { firstWorkImage, type ShowcaseWebsite } from "@/lib/websiteShowcase";

/** Project cards that open the matching project in Work. */
export function FeaturedWork({ items, locale }: { items: ShowcaseWebsite[]; locale: Locale }) {
  const copy = getCopy(locale);
  return (
    <ul className="mt-4 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
      {items.map((item) => {
        const preview = firstWorkImage(item.previewImages);
        const image = preview ?? item.screenshotPages?.[0]?.screenshots.desktop;
        return (
          <li key={item.id} className="min-w-0">
            <Link href={`${localizedPath(locale, "/about")}?project=${item.slug ?? encodeURIComponent(item.name)}`} data-featured-work
              className="card group flex h-full flex-col overflow-hidden no-underline transition-colors hover:border-[hsl(var(--accent)/0.5)]">
              {image && <span className="m-2 mb-0 flex aspect-[16/10] items-center justify-center overflow-hidden rounded-xl bg-[var(--page-bg)]">
                <img src={image} alt="" loading="eager" className={`h-full w-full ${preview ? "object-contain" : "object-cover object-top"}`} />
              </span>}
              <span className="flex flex-1 flex-col gap-1 p-4">
                <span className="grid grid-cols-[auto_1fr] items-center gap-1.5 text-xs text-[var(--page-muted)]">
                  <span className="col-span-full text-base font-semibold text-[var(--page-text)] [overflow-wrap:anywhere]">{item.slug === "llm-simulator" ? "LLM Interaction Simulator" : item.name}</span>
                  {item.type && <span className="font-medium">{copy.work.types[item.type]}</span>}
                  {item.year && <span className="ml-auto font-mono text-xs text-[var(--page-muted)]">{item.year}</span>}
                </span>
                <span className="text-sm text-[var(--page-muted)]">{item.shortDescription || item.description}</span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
