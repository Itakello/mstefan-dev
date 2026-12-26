"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { JourneyTree } from "./JourneyTree";
import { careerEntryKey, MAIN_KEY } from "./CareerGraph";
import { selectionSlugs } from "@/lib/selectionSlugs";
import type { CareerContent } from "@/lib/cms/career-media";
import type { Locale } from "@/lib/i18n/config";
import type { ShowcaseWebsite } from "@/lib/websiteShowcase";
import { journeySelection } from "@/lib/journeyResearch";
import { localizedPath } from "@/lib/i18n/routing";

type Props = { expanded?: boolean; setExpanded?: (value: boolean) => void; jobs: NonNullable<CareerContent["jobs"]>; projects: ShowcaseWebsite[]; locale: Locale; home?: boolean; now: number; filterType?: string; search?: string; profileSearchText?: string[] };

export function JourneyNav({expanded, setExpanded, jobs, projects, locale, home = false, now, filterType, search, profileSearchText}: Props) {
  const [homeOpen, setHomeOpen] = useState(false);
  const router = useRouter();
  const query = useSearchParams();
  const slugs = selectionSlugs(jobs.map(job => (job.branchName ?? "").replace(/^[^/]+\//, "")));
  const index = slugs.indexOf(query.get("experience") ?? "");
  const { project } = journeySelection(projects, jobs, query.get("project"), query.get("experience"));
  const selected = project ? "project:" + (project.slug ?? project.id) : "job:" + (index < 0 ? MAIN_KEY : careerEntryKey(jobs[index], index));

  function select(key: string) {
    const params = new URLSearchParams();
    const filter = query.get("show");
    if (!home && filter) params.set("show", filter);
    if (!home && filterType) params.set("type", filterType);
    if (key.startsWith("project:")) params.set("project", key.slice(8));
    else {
      const i = jobs.findIndex((job, j) => careerEntryKey(job, j) === key.slice(4));
      if (i >= 0) params.set("experience", slugs[i]);
    }
    const href = localizedPath(locale, "/about") + (params.size ? "?" + params : "");
    if (home) router.push(`/${locale}/about?${params}`);
    else {
      window.history.pushState(null, "", href);
    }
  }
  return <JourneyTree filterType={filterType} expanded={expanded ?? homeOpen} setExpanded={setExpanded ?? setHomeOpen} filter={home ? null : query.get("show")} jobs={jobs} projects={projects} locale={locale} now={now} home={home} selected={home ? "" : selected} onSelect={select} search={search} profileSearchText={profileSearchText} />;
}
