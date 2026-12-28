import Image from "next/image";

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

export function JourneyIcon({ entry, size = 24 }: { entry: Entry; size?: number }) {
  const host = entry !== "profile" && "url" in entry ? entry.url?.match(/^https:\/\/(?:www\.)?([^/]+)/i)?.[1].toLowerCase() : undefined;
  const dimensions = { width: size, height: size, alt: "", unoptimized: true };
  if (entry === "profile" || host === "mstefan.dev") return <>
    <Image {...dimensions} src="/icon-light.png" className="dark:hidden" />
    <Image {...dimensions} src="/icon.png" className="hidden dark:block" />
  </>;
  const mark = "branchName" in entry ? organizations.get(entry.branchName) : host === "thekarakaltimes.com" ? "karakal" : undefined;
  if (!mark) return null;
  return <Image {...dimensions} src={`/journey/${mark}.png`} style={{ height: size }}
    className={mark === "uva" ? "object-contain dark:invert" : "object-contain"} />;
}
