import Image from "next/image";
import { Building2 } from "lucide-react";
import { BRAND_ICON_CLASS } from "@/lib/iconStyles";

// The orange rounded square is part of the 48px frame in https://www.amazon.com/favicon.ico.
// The Karakal Times app/icon.svg (df7eb54) includes the cream #f2ead8 rect (64×64, rx=8).
const organizations = new Map([
  ["work/amazon", "amazon"],
  ["education/trento-master", "unitn"],
  ["education/trento-bachelor", "unitn"],
  ["work/trento-internship", "unitn"],
  ["work/tutoring", "unitn"],
  ["research/amsterdam", "uva"],
  ["research/mobs-fbk", "fbk"],
]);

type Entry = { branchName: string } | { url?: string } | "profile";

export function JourneyIcon({ entry, organizationMetadata = false }: { entry: Entry; organizationMetadata?: boolean }) {
  const host = entry !== "profile" && "url" in entry ? entry.url?.match(/^https:\/\/(?:www\.)?([^/]+)/i)?.[1].toLowerCase() : undefined;
  const dimensions = { width: 16, height: 16, alt: "", unoptimized: true };
  if (entry === "profile" || host === "mstefan.dev") return <>
    <Image {...dimensions} src="/icon-light.png" className={`${BRAND_ICON_CLASS} dark:hidden`} />
    <Image {...dimensions} src="/icon.png" className={`${BRAND_ICON_CLASS} hidden dark:block`} />
  </>;
  const mark = "branchName" in entry ? organizations.get(entry.branchName) : host === "thekarakaltimes.com" ? "karakal" : undefined;
  if (!mark) return organizationMetadata ? <Building2 size={16} aria-hidden="true" /> : null;
  const logo = <Image {...dimensions} src={`/journey/${mark}.png`}
    className={`${BRAND_ICON_CLASS} object-contain${mark === "uva" ? " dark:invert" : ""}`} />;
  if (mark !== "unitn" && mark !== "fbk") return logo;
  return <span className="relative isolate flex shrink-0 dark:before:absolute dark:before:-inset-1 dark:before:-z-10 dark:before:rounded-md dark:before:bg-white">{logo}</span>;
}
