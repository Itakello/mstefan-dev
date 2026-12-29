import Image from "next/image";
import { journeyArtwork, type JourneyMark } from "@/lib/journeyMarks";

// The orange rounded square is part of the 48px frame in https://www.amazon.com/favicon.ico.
// The Karakal Times app/icon.svg (df7eb54) includes the cream #f2ead8 rect (64×64, rx=8).
const organizations = new Map<string, JourneyMark>([
  ["work/monte-ferro", "monte-ferro"],
  ["work/amazon", "amazon"],
  ["education/segato", "segato"],
  ["education/trento-master", "unitn"],
  ["education/trento-bachelor", "unitn"],
  ["work/trento-internship", "unitn"],
  ["work/tutoring", "unitn"],
  ["research/amsterdam", "uva"],
  ["research/mobs-fbk", "fbk"],
]);

const projectMarks = new Map<string, JourneyMark>([["nevegapp", "nevegapp"], ["plantalot", "plantalot"]]);

type Entry = { branchName: string } | { url?: string; slug?: string } | "profile";

export function JourneyIcon({ entry }: { entry: Entry }) {
  const host = entry !== "profile" && "url" in entry ? entry.url?.match(/^https:\/\/(?:www\.)?([^/]+)/i)?.[1].toLowerCase() : undefined;
  const dimensions = { width: 20, height: 20, alt: "", unoptimized: true };
  if (entry === "profile" || host === "mstefan.dev") return <span className="journey-mark">
    <Image {...dimensions} src="/icon-light.png" className="dark:hidden" />
    <Image {...dimensions} src="/icon.png" className="hidden dark:block" />
  </span>;
  const slug = "slug" in entry ? entry.slug : undefined;
  const mark = "branchName" in entry ? organizations.get(entry.branchName)
    : host === "thekarakaltimes.com" ? "karakal"
    : slug && projectMarks.get(slug);
  if (!mark) return null;
  const { size, dark, rounded } = journeyArtwork(mark);
  return (
    <span className={dark === "backdrop" ? "journey-mark journey-mark-contrast" : "journey-mark"}>
      <Image src={`/journey/${mark}.png`} alt="" unoptimized width={size} height={size}
        className={`object-contain${dark === "invert" ? " dark:invert" : ""}`}
        style={{ width: size, height: size, borderRadius: rounded ? 4 : undefined }} />
    </span>
  );
}
