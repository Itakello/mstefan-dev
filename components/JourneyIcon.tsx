import Image from "next/image";
import { AppWindow, BriefcaseBusiness, Globe, GraduationCap, Layers, Microscope, Wrench } from "lucide-react";
import type { ShowcaseWebsite } from "@/lib/websiteShowcase";

export const projectIcons = { Website: Globe, App: AppWindow, Tool: Wrench, Research: Microscope };

const organizations = new Map([
  ["work/amazon", "amazon"],
  ["education/trento-master", "unitn"],
  ["education/trento-bachelor", "unitn"],
  ["work/trento-internship", "unitn"],
  ["work/tutoring", "unitn"],
  ["research/amsterdam", "uva"],
  ["research/mobs-fbk", "fbk"],
]);

type Entry = { branchName?: string | null } | { project: ShowcaseWebsite } | { profile: true };

export function JourneyIcon({ entry, size = 24 }: { entry: Entry; size?: number }) {
  const project = "project" in entry ? entry.project : undefined;
  const branch = "branchName" in entry ? entry.branchName : undefined;
  const host = project?.url?.match(/^https:\/\/(?:www\.)?([^/]+)/i)?.[1].toLowerCase();
  const dimensions = { width: size, height: size, alt: "", unoptimized: true };
  if ("profile" in entry || host === "mstefan.dev") return <>
    <Image {...dimensions} src="/icon-light.png" className="dark:hidden" />
    <Image {...dimensions} src="/icon.png" className="hidden dark:block" />
  </>;
  const mark = host === "thekarakaltimes.com" ? "karakal" : organizations.get(branch ?? "");
  if (mark) return <Image {...dimensions} src={`/journey/${mark}.png`} className="object-contain" />;
  const Icon = project ? (project.type ? projectIcons[project.type] : Layers)
    : branch?.startsWith("education/") ? GraduationCap
    : branch?.startsWith("research/") ? Microscope : BriefcaseBusiness;
  return <Icon size={size} strokeWidth={1.6} aria-hidden="true" className="text-[var(--page-muted)]" />;
}
