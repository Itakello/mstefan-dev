import Image from "next/image";

import { BRAND_ICON_CLASS } from "@/lib/iconStyles";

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

export function JourneyIcon({ entry }: { entry: Entry }) {
  const host = entry !== "profile" && "url" in entry ? entry.url?.match(/^https:\/\/(?:www\.)?([^/]+)/i)?.[1].toLowerCase() : undefined;
  const dimensions = { width: 16, height: 16, alt: "", unoptimized: true };
  if (entry === "profile" || host === "mstefan.dev") return <>
    <Image {...dimensions} src="/icon-light.png" className={`${BRAND_ICON_CLASS} dark:hidden`} />
    <Image {...dimensions} src="/icon.png" className={`${BRAND_ICON_CLASS} hidden dark:block`} />
  </>;
  const mark = "branchName" in entry ? organizations.get(entry.branchName) : host === "thekarakaltimes.com" ? "karakal" : undefined;
  if (!mark) return null;
  return <Image {...dimensions} src={`/journey/${mark}.png`}
    className={`${BRAND_ICON_CLASS} object-contain${mark === "uva" ? " dark:invert" : ""}`} />;
}
