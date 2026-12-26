"use client";

import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { X } from "lucide-react";
import { BranchTag } from "./Branch";
import { Graph, CalendarYears, careerEntryKey, MAIN_KEY, DEFAULT_MAINLINE_COLOR } from "./CareerGraph";
import { careerSpan, layoutCareerRows, careerBranchColor, formatCareerMonth, formatCareerPeriod, monthStart } from "@/lib/career-timeline";
import type { CareerContent } from "@/lib/cms/career-media";
import { projectBranch, researchBranch, researchExperience } from "@/lib/journeyResearch";
import { getCopy } from "@/lib/i18n/copy";
import { matchesJourneySearch } from "@/lib/journeySearch";
import type { Locale } from "@/lib/i18n/config";
import type { ShowcaseWebsite } from "@/lib/websiteShowcase";
import styles from "./JourneyTree.module.css";

type Job = NonNullable<CareerContent["jobs"]>[number];
type Props = { expanded: boolean; setExpanded: (value: boolean) => void; filter: string | null; filterType?: string; locale: Locale; jobs: Job[]; projects: ShowcaseWebsite[]; home: boolean; selected: string; onSelect: (key: string) => void; now?: number; search?: string; profileSearchText?: string[] };
const DAY = 86400000;
export function journeyProjectKey(project: ShowcaseWebsite) { return `project:${project.slug ?? project.id}`; }
export function journeyJobKey(job: Job, index: number) { return `job:${careerEntryKey(job, index)}`; }
export const JOURNEY_PERSONAL_KEY = `job:${MAIN_KEY}`;

type Filter = Pick<Props, "filter" | "filterType">;

function useFilterMix(filter: string | null, filterType?: string) {
  const [mix, setMix] = useState([{ filter, filterType, weight: 1 }]);
  const current = useRef(mix);
  useLayoutEffect(() => {
    const target = { filter, filterType, weight: 1 };
    const from = current.current.filter(item => item.filter !== filter || item.filterType !== filterType);
    if (!from.length) return;
    const remaining = from.reduce((sum, item) => sum + item.weight, 0);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const start = performance.now();
    let frame: number;
    function tick(time: number) {
      const t = reduced.matches ? 1 : Math.min(1, Math.max(0, time - start) / 360);
      const progress = t * t * (3 - 2 * t);
      current.current = t === 1 || !remaining ? [target] : [
        ...from.map(item => ({ ...item, weight: item.weight * (1 - progress) })),
        { ...target, weight: 1 - remaining * (1 - progress) },
      ];
      setMix(current.current);
      if (t < 1 && remaining) frame = requestAnimationFrame(tick);
    }
    tick(start);
    return () => cancelAnimationFrame(frame);
  }, [filter, filterType]);
  return mix;
}

export function JourneyTree({ locale, jobs, projects, home, selected, onSelect, now = Date.now(), filter, filterType, expanded, setExpanded, search = "", profileSearchText = [] }: Props) {
  const [hover, setHover] = useState("");
  const toggle = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const revealedSelection = useRef<string | null>(null);
  const [metrics, setMetrics] = useState<{height: number; center: number}[]>([]);
  const it = locale === "it";
  const categories = getCopy(locale).work.types;
  const cutoff = home ? now - 365 * DAY : -Infinity;
  const entries = jobs.map((job, index) => {
    const project = job.branchName ? projects.find(item => researchBranch(item) === job.branchName) : undefined;
    const { end, ongoing } = careerSpan(job, now);
    return { key: project ? journeyProjectKey(project) : journeyJobKey(job, index), job, project, branch: job, time: end === null ? NaN : ongoing ? now : monthStart(end) };
  });
  const work = projects.filter(project => !researchExperience(project, jobs)).map(project => {
    const explicitDate = Date.parse(project.timelineDate ?? "");
    const year = Number.isFinite(explicitDate) ? new Date(explicitDate).getUTCFullYear() : Number(project.year);
    const branch = jobs.find(job => {
      if (job.branchName !== projectBranch(project)) return false;
      const { start, end, ongoing } = careerSpan(job, now);
      if (start === null || end === null) return false;
      const first = monthStart(start), last = ongoing ? end : monthStart(end);
      return Number.isFinite(explicitDate)
        ? explicitDate > first && explicitDate <= last
        : first < Date.UTC(year + 1, 0) && last >= Date.UTC(year, 0);
    });
    if (Number.isFinite(explicitDate)) {
      return { key: journeyProjectKey(project), project, job: null, branch, time: Math.min(now, explicitDate) };
    }
    if (!branch) {
      const peers = projects.filter(item => item.year === project.year && !projectBranch(item));
      const end = Math.min(now, Date.UTC(year + 1, 0));
      const time = end - (end - Date.UTC(year, 0)) * (peers.indexOf(project) + 1) / (peers.length + 1);
      return { key: journeyProjectKey(project), project, job: null, branch, time };
    }
    const month = project.slug === "pruning-tom" ? 1 : 6;
    const span = careerSpan(branch, now);
    const time = Math.min(now, Date.UTC(year, month), span.ongoing ? now : monthStart(span.end!));
    const first = monthStart(span.start!);
    return { key: journeyProjectKey(project), project, job: null, branch: time > first ? branch : undefined, time: Math.max(time, first) };
  });
  const rows = [...entries, ...work]
    .filter(r => !home || (r.job ? careerSpan(r.job, now).end ?? -Infinity : r.time) >= cutoff)
    .sort((a,b) => (b.time || -Infinity) - (a.time || -Infinity) || Number(Boolean(b.job)) - Number(Boolean(a.job)));
  const searching = !home && Boolean(search.trim());
  const narrowed = searching || Boolean(filterType);
  const profile = getCopy(locale).career;
  const profileMatches = !searching || matchesJourneySearch(search, [profile.mainTitle, profile.mainSubtitle, ...profileSearchText]);
  const profileVisible = !filterType && filter !== "work" && profileMatches;
  const included = ({ job, project }: typeof rows[number], { filter, filterType }: Filter) => {
    if (filterType) return filter === "work"
      ? project?.type?.toLowerCase() === filterType
      : Boolean(job?.branchName?.startsWith(filterType + "/"));
    return Boolean(job && project) || (job ? filter !== "work" : filter !== "experience");
  };
  const visible = (row: typeof rows[number]) => included(row, { filter, filterType });
  const renderedRows = searching ? rows.filter(({ job, project }) => matchesJourneySearch(search, [
    job?.role, project?.name, job?.company, job?.positionTitle, job?.place, job && formatCareerPeriod(job, locale, now),
    project?.year, project?.timelineDate && formatCareerMonth(project.timelineDate, locale), project?.type && categories[project.type], project?.language, ...(project?.tags ?? []),
    job?.summary, project?.shortDescription, project?.description,
  ])) : rows;
  const matchingRows = renderedRows.filter(visible);
  const resultCount = matchingRows.length + Number(profileVisible);
  const emptySearch = narrowed && resultCount === 0;

  // Keep the branches needed to draw the matching entries and their parent paths.
  const contextJobs = new Set<Job>();
  for (const row of searching ? renderedRows : []) {
    let branch = row.branch;
    while (branch && !contextJobs.has(branch)) {
      contextJobs.add(branch);
      const parent = branch.parentBranchName;
      branch = parent ? jobs.find(job => job.branchName === parent) : undefined;
    }
  }
  const graphJobs = searching ? jobs.filter(job => contextJobs.has(job)) : jobs;
  const junctionDates = new Set(graphJobs.flatMap(job => {
    const { start, end, ongoing } = careerSpan(job, now);
    return start === null || end === null ? [] : [monthStart(start), ongoing ? now : monthStart(end)];
  }));
  const layoutJobs = searching ? graphJobs.map(job => ({ ...job, id: careerEntryKey(job, jobs.indexOf(job)) })) : jobs;
  const datedMatches = searching ? [...renderedRows.map(row => row.time), ...graphJobs.flatMap(job => {
    const span = careerSpan(job, now);
    return [span.start ?? NaN, span.end ?? NaN];
  })].filter(Number.isFinite) : [];
  const firstYear = new Date(Math.min(now, ...datedMatches)).getUTCFullYear();
  const lastYear = new Date(Math.max(now, ...datedMatches)).getUTCFullYear();
  const signature = renderedRows.map(r => r.key).join(",");
  useLayoutEffect(() => {
    if (emptySearch) return;
    const element = list.current!;
    const nodes = Array.from(element.children);
    const measure = () => setMetrics(nodes.map(node => {
      const box = node.getBoundingClientRect();
      const title = node.querySelector("strong")!.getBoundingClientRect();
      return {height: box.height, center: title.top - box.top + title.height / 2};
    }));
    const observer = new ResizeObserver(measure);
    nodes.forEach(node => observer.observe(node));
    measure();
    return () => observer.disconnect();
  }, [signature, expanded, locale, emptySearch]);

  const mix = useFilterMix(filter, filterType);
  const statusWeight = searching ? 1 : mix.reduce((sum, item) => sum + (item.filterType ? item.weight : 0), 0);
  // Blend the date scales so paths, junctions, labels and years move together.
  const scales = mix.map(mode => {
    const density = new Map<number, number>();
    for (const {time} of (home ? [...entries, ...work] : renderedRows).filter(row => included(row, mode))) {
      const year = new Date(time).getUTCFullYear();
      density.set(year, (density.get(year) ?? 0) + 1);
    }
    function calendar(time: number) {
      let y = 24;
      for (let end = now; end > time;) {
        const year = new Date(end - 1).getUTCFullYear();
        const jan = Date.UTC(year, 0);
        const start = Math.max(jan, time);
        const span = searching || mode.filterType ? 36 + 62 * (density.get(year) ?? 0) : Math.max(78, 72 + 62 * (density.get(year) ?? 0));
        y += span * (end - start) / (Date.UTC(year + 1, 0) - jan);
        end = start;
      }
      return y;
    }
    // Stretch only the intervals where the rendered titles would collide.
    const profile = mode.filterType || mode.filter === "work" || !profileMatches ? {center: 24, height: 0} : metrics[0] ?? {center: 36, height: 54};
    const anchors = [{base: 24, y: profile.center}];
    const centers = new Map<string, number>();
    let bottom = profile.height;
    let occupied = bottom;
    const events = renderedRows.flatMap((row, i) => included(row, mode) && Number.isFinite(row.time)
      ? [{ time: row.time, row, i }] : []);
    const jobDates = new Set(events.filter(({ row }) => row.job).map(({ time }) => time));
    const markers = [...junctionDates].filter(time => !jobDates.has(time) && time < now)
      .map(time => ({ time, row: null, i: -1 }));
    for (const { time, row, i } of [...events, ...markers].sort((a,b) => b.time - a.time || Number(Boolean(b.row?.job || !b.row)) - Number(Boolean(a.row?.job || !a.row)))) {
      const base = calendar(time);
      const previous = anchors[anchors.length - 1];
      const {center, height} = row ? metrics[i + 1] ?? (row.job ? {center: 36, height: 86} : {center: 16, height: 52}) : {center: 10, height: 20};
      const top = Math.max(occupied, previous.y + base - previous.base - center, previous.y + 20 - center);
      if (row) {
        centers.set(row.key, top + center);
        bottom = top + height;
      }
      anchors.push({base, y: top + center});
      occupied = top + height;
    }
    function position(time: number) {
      const base = calendar(time);
      const exact = anchors.find((anchor, index) => index > 0 && anchor.base === base);
      if (exact) return exact.y;
      const next = anchors.findIndex(anchor => anchor.base > base);
      if (next < 0) {
        const last = anchors[anchors.length - 1];
        return last.y + base - last.base;
      }
      const a = anchors[next - 1], b = anchors[next];
      return a.y + (base - a.base) * (b.y - a.y) / (b.base - a.base);
    }
    return {position, centers, bottom, weight: mode.weight};
  });
  const position = (time: number) => scales.reduce((y, scale) => y + scale.weight * scale.position(time), 0);
  const bottom = scales.reduce((y, scale) => y + scale.weight * scale.bottom, 0);
  const undated = new Map<number, number>();
  const undatedProjects = new Map<string, number>();
  let end = Math.max(bottom, ...graphJobs.map(job => position(careerSpan(job, now).start ?? now)), datedMatches.length ? position(Date.UTC(firstYear, 0)) : 0, searching ? position(now) * 2 : 0);
  renderedRows.forEach((row, i) => {
    if (Number.isFinite(row.time)) return;
    const {center, height} = metrics[i + 1] ?? {center: 36, height: 86};
    if (row.job) undated.set(graphJobs.indexOf(row.job), end + center);
    else undatedProjects.set(row.key, end + center);
    end += height * mix.reduce((sum, item) => sum + (included(row, item) ? item.weight : 0), 0);
  });
  const rowY = (row: {key: string; time: number}) =>
    scales.reduce((y, scale) => y + scale.weight * (scale.centers.get(row.key) ?? scale.position(row.time)), 0);
  const projectY = (row: {key: string; time: number}) => undatedProjects.get(row.key) ?? rowY(row);
  const layout = layoutCareerRows(layoutJobs, now, {rowHeight: 1, top: position(now) * 2, maxWidth: 88, spacing: 19, position, undated});
  if (searching && datedMatches.length) {
    layout.todayY = position(now);
    layout.yearMarkers = Array.from({ length: lastYear - firstYear + 1 }, (_, index) => {
      const year = lastYear - index;
      return { year, y: position(Date.UTC(year, 0)) };
    });
  }
  const tops = renderedRows.map((row, i) => {
    const y = row.job ? undated.get(graphJobs.indexOf(row.job)) ?? rowY(row) : projectY(row);
    return y - (metrics[i + 1]?.center ?? (row.job ? 36 : 16));
  });
  const height = home ? bottom + 38 : Math.max(layout.height, end + 8);
  useLayoutEffect(() => {
    if (home || !metrics.length || revealedSelection.current === selected) return;
    if (narrowed) {
      revealedSelection.current = selected;
      return;
    }
    const tree = list.current?.closest("nav");
    const button = list.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
    if (!tree || !button || getComputedStyle(tree).overflowY !== "auto") return;
    revealedSelection.current = selected;
    const offset = button.getBoundingClientRect().top - tree.getBoundingClientRect().top;
    if (offset < 0 || offset + button.offsetHeight > tree.clientHeight) {
      tree.scrollTop += offset - tree.clientHeight * 0.38;
    }
  }, [home, selected, metrics, expanded, filter, height, narrowed]);
  useLayoutEffect(() => {
    if (search.trim()) list.current?.closest("nav")?.scrollTo({ top: 0 });
  }, [search]);
  const selectedJob = rows.find(row => row.key === selected)?.job;
  const active = selectedJob ? careerEntryKey(selectedJob, jobs.indexOf(selectedJob)) : selected.slice(4);
  function graphKey(key: string) {
    return entries.find(row => journeyJobKey(row.job, jobs.indexOf(row.job)) === "job:" + key)?.key ?? "job:" + key;
  }
  function choose(key: string) {
    setExpanded(false);
    onSelect(key.startsWith("job:") ? graphKey(key.slice(4)) : key);
  }
  const years = layout.yearMarkers.filter((m,i,all) => !i || m.y - all[i-1].y > 17);
  const selectable = (key: string) => key === MAIN_KEY ? profileVisible : matchingRows.some(row => row.key === graphKey(key));
  const graph = <Graph name="desktop" layout={{...layout,height}} jobs={layoutJobs} activeKey={active}
    highlighted={key => key === active || hover === graphKey(key) || (home && key === MAIN_KEY)}
    canSelect={key => home || selectable(key)}
    onHover={key => setHover(key ? graphKey(key) : "")}
    onSelect={key => choose("job:" + key)} rowBands={false} className={styles.svg} />;
  return <nav aria-label={it ? "Esperienze e progetti" : "Experience and projects"}
    className={`${styles.tree} ${home ? styles.recent : ""} ${expanded ? styles.expanded : ""} ${emptySearch ? styles.emptySearch : ""}`}
    onKeyDown={event => { if (event.key === "Escape" && expanded) {
      setExpanded(false);
      toggle.current?.focus({ preventScroll: true });
    } }}
    style={{"--graph-width": layout.width+"px", "--career-main": DEFAULT_MAINLINE_COLOR} as CSSProperties}>
    <button type="button" ref={toggle} className={styles.toggle} aria-expanded={expanded} aria-label={expanded ? (it ? "Chiudi percorso" : "Close journey") : (it ? "Espandi percorso" : "Expand journey")} onClick={() => setExpanded(!expanded)}>{expanded && <X size={18}/>}</button>
    {(narrowed || statusWeight > 0) && <p role="status" aria-hidden={!narrowed} style={{ height: `${statusWeight * 2.25}rem`, opacity: statusWeight }}
      className={`${styles.searchStatus} flex items-center overflow-hidden px-2 text-sm text-[var(--page-muted)]`}>{resultCount ? (it ? `${resultCount} ${resultCount === 1 ? "risultato" : "risultati"}` : `${resultCount} ${resultCount === 1 ? "result" : "results"}`) : (it ? "Nessun risultato" : "No results")}</p>}
    <div className={styles.body} style={{minHeight: height}}>
      <CalendarYears layout={{...layout,yearMarkers:years}} label={it ? "Anni" : "Years"} locale={locale} now={now}/>
      <div className={styles.graph}>
        <div className={filter === "work" || narrowed ? styles.muted : undefined}>
          {graph}
        </div>
        {renderedRows.map(r => {
          if (!r.project || r.job) return null;
          const branchIndex = r.branch ? graphJobs.indexOf(r.branch) : -1;
          const x = layout.entries[branchIndex]?.x ?? layout.mainX;
          const color = careerBranchColor(r.branch?.branchName, r.branch?.color) ?? DEFAULT_MAINLINE_COLOR;
          return <button key={r.key} type="button" tabIndex={-1} aria-hidden="true" disabled={!visible(r)} className={styles.dot}
            style={{left:x,top:projectY(r),color}} data-project-dot={r.key} data-active={visible(r) && (r.key===selected || hover===r.key)}
            onClick={()=>choose(r.key)} />;
        })}
      </div>
      <ol ref={list} className={styles.rows} data-filtering={mix.length > 1 || undefined}>
        <li className={profileVisible ? undefined : "invisible"}><button className={styles.row} type="button" aria-pressed={selected===JOURNEY_PERSONAL_KEY} onClick={()=>choose(JOURNEY_PERSONAL_KEY)}>
          <BranchTag name="master"/><strong>{it?"Ingegnere del software":"Software engineer"}</strong>
        </button></li>
        {renderedRows.map((r,i) => <li data-entry={visible(r) || undefined} className={visible(r) ? undefined : "invisible"} key={r.key} style={{position:"absolute",width:"100%",top:tops[i]}}>
          <button type="button" className={styles.row} aria-pressed={r.key===selected} data-hover={hover===r.key}
            onMouseEnter={()=>setHover(r.key)} onMouseLeave={()=>setHover("")} onClick={()=>choose(r.key)}>
            {r.job ? <>
              <BranchTag name={r.job.branchName} color={r.job.color} showIcon={false}/>
              <strong>{r.job.role}</strong>{r.project && <span>{r.project.name}</span>}<span>{r.job.company}</span>
              <time>{formatCareerPeriod(r.job,locale,now)}</time>
            </> : r.project && <>
              <strong>{r.project.name}</strong>
              <span className="text-xs">
                <time dateTime={r.project.timelineDate}>{r.project.timelineDate ? formatCareerMonth(r.project.timelineDate, locale) : r.project.year}</time>
                {r.project.type && <> · {categories[r.project.type]}</>}
              </span>
            </>}
          </button>
        </li>)}
      </ol>
    </div>
    {home && <button className={styles.explore} onClick={()=>choose(JOURNEY_PERSONAL_KEY)}>{it?"Percorso completo":"Full journey"} ↗</button>}
  </nav>;
}
