"use client";

import { useId, useMemo, useRef, useState, type CSSProperties, type FocusEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent } from "react";
import { Building2, CalendarDays, MapPin, UserRound } from "lucide-react";
import { BranchTag } from "@/components/Branch";
import type { CareerContent } from "@/lib/cms/career-media";
import type { Locale } from "@/lib/i18n/config";
import { getCopy } from "@/lib/i18n/copy";
import { careerBranchColor, formatCareerPeriod, layoutCareerRows } from "@/lib/career-timeline";
import styles from "./CareerGraph.module.css";

export const MAIN_KEY = "__career_main__";
export const DEFAULT_MAINLINE_COLOR = "#25b8f3";
const TOP = 64;
const ROW = { desktop: 116, mobile: 140 };
const MAX_WIDTH = { desktop: 160, mobile: 56 };

type Job = NonNullable<CareerContent["jobs"]>[number];
type Layout = ReturnType<typeof layoutCareerRows>;

export function careerEntryKey(job: Job, index: number) {
  return job.id ?? `entry-${index}`;
}

export function CareerEntryMetadata({ job, locale, now, className, compact = false }: {
  job: Job; locale: Locale; now: number; className: string; compact?: boolean;
}) {
  const iconSize = compact ? 13 : 16;
  return <span className={className}>
    <span><Building2 size={iconSize} aria-hidden="true" />{job.company}</span>
    {job.place && <span><MapPin size={iconSize} aria-hidden="true" />{job.place}</span>}
    <span className={compact ? styles.period : undefined}><CalendarDays size={iconSize} aria-hidden="true" />{formatCareerPeriod(job, locale, now)}</span>
    {!compact && job.positionTitle && <span><UserRound size={iconSize} aria-hidden="true" />{job.positionTitle}</span>}
  </span>;
}

type Accessible = { label: (index: number | null) => string; description: string };

/**
 * One drawing of the graph. Hovering or tapping a branch, or the band beside an entry, acts like that entry's row.
 * Only the desktop drawing is a keyboard and screen reader control; the rows carry selection on phones.
 */
function Graph({ layout, jobs, activeKey, highlighted, className, name, onSelect, onHover, accessible }: { layout: Layout; jobs: Job[]; activeKey: string; highlighted: (key: string) => boolean; className: string; name: "desktop" | "phone"; onSelect: (key: string, fromKeyboard?: boolean) => void; onHover: (key: string | null) => void; accessible?: Accessible }) {
  const gapID = useId();
  const paintOrder = [...layout.entries].sort((a, b) => b.lane - a.lane);
  const rowHeight = name === "desktop" ? ROW.desktop : ROW.mobile;
  const head = (entry: Layout["entries"][number]) => entry.dated && !entry.ongoing ? entry.mergeX : entry.x;
  // Hit areas never reach a neighbouring lane, however tightly the lanes are fitted.
  const hitWidth = Math.min(14, layout.spacing);
  const hitRadius = Math.min(10, Math.max(4.5, layout.spacing / 2));
  // Several branches can share one junction dot; repeated clicks cycle through them.
  const selectJunction = (x: number, y: number) => {
    const sharing = layout.entries.filter((entry) => (entry.forkX === x && entry.forkY === y) || (head(entry) === x && entry.headY === y));
    const current = sharing.findIndex((entry) => entry.key === activeKey);
    onSelect(sharing[(current + 1) % sharing.length].key);
  };
  const control = (key: string, index: number | null) => ({
    onClick: () => onSelect(key), onMouseEnter: () => onHover(key),
    ...accessible && {
      role: "button", tabIndex: 0, "aria-label": accessible.label(index), "aria-pressed": activeKey === key,
      onKeyDown: (event: ReactKeyboardEvent<SVGGElement>) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(key, true); } },
      onFocus: (event: FocusEvent<SVGGElement>) => { if (event.currentTarget.matches(":focus-visible")) onHover(key); }, onBlur: () => onHover(null),
    },
  });
  const mainHeadY = layout.todayY ?? TOP / 2;
  const mainPath = `M${layout.mainX} ${layout.height} V${layout.todayY === null ? mainHeadY : layout.calendarTop}`;
  return (
    <svg data-career-graph={name} className={`${styles.graph} ${className}`} viewBox={`0 0 ${layout.width} ${layout.height}`} width={layout.width} height={layout.height}
      onMouseLeave={() => onHover(null)} {...accessible ? { role: "group", "aria-label": accessible.description } : { "aria-hidden": true }}>
      <g className={styles.rowBands}>
        <rect x="0" y="0" width={layout.width} height={TOP} onMouseEnter={() => onHover(MAIN_KEY)} onClick={() => onSelect(MAIN_KEY)} />
        {layout.order.map((index) => <rect key={layout.entries[index].key} x="0" y={layout.rowY[index] - rowHeight / 2} width={layout.width} height={rowHeight}
          onMouseEnter={() => onHover(layout.entries[index].key)} onClick={() => onSelect(layout.entries[index].key)} />)}
      </g>
      <defs>
        {layout.entries.map((entry) => <mask key={entry.key} id={`${gapID}-${entry.index}`} maskUnits="userSpaceOnUse" x="0" y="0" width={layout.width} height={layout.height}>
          <rect width={layout.width} height={layout.height} fill="white" />
          <circle cx={entry.forkX} cy={entry.forkY} r="6" fill="black" />
          <circle cx={head(entry)} cy={entry.headY} r="6" fill="black" />
        </mask>)}
      </defs>
      <g data-career-main-branch data-highlighted={highlighted(MAIN_KEY)} className={styles.branchGroup} {...control(MAIN_KEY, null)}>
        <path d={mainPath} className={styles.hitPath} strokeWidth={hitWidth} />
        <path d={mainPath} className={styles.mainPath} />
        <circle data-career-today-mark={layout.todayY !== null || undefined} cx={layout.mainX} cy={mainHeadY} r="4" className={styles.mainDot} />
      </g>
      {paintOrder.map((entry) => {
        const job = jobs[entry.index];
        const color = careerBranchColor(job.branchName, job.color);
        return <g key={entry.key} data-career-branch={entry.key} data-highlighted={highlighted(entry.key)} className={styles.branchGroup} style={{ "--branch-color": color } as CSSProperties}
          {...control(entry.key, entry.index)}>
          <path d={entry.path} className={styles.hitPath} strokeWidth={hitWidth} />
          <path d={entry.path} mask={`url(#${gapID}-${entry.index})`} className={styles.branch} />
          {[{ x: entry.forkX, y: entry.forkY, head: false }, { x: head(entry), y: entry.headY, head: true }].map((dot) => (
            <g key={String(dot.head)} onClick={(event) => { event.stopPropagation(); selectJunction(dot.x, dot.y); }}>
              <circle cx={dot.x} cy={dot.y} r={hitRadius} className={styles.hitDot} />
              <circle data-career-head={dot.head || undefined} cx={dot.x} cy={dot.y} r="4.5" fill={color} className={styles.dot} />
            </g>
          ))}
        </g>;
      })}
    </svg>
  );
}

function CalendarYears({ layout, label, locale, now }: { layout: Layout; label: string; locale: Locale; now: number }) {
  const { yearMarkers, todayY, calendarTop } = layout;
  if (todayY === null) return null;
  const today = locale === "it" ? "Oggi" : "Today";
  const date = new Date(now);
  const dateLabel = new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(date);
  const visibleYears = yearMarkers.filter(({ y }) => y >= calendarTop && Math.abs(y - todayY) >= 16);
  return <ol role="list" aria-label={label} data-career-years className={styles.years}>
    <li data-career-today className={`${styles.year} ${styles.today}`} style={{ top: todayY }}>
      <time dateTime={date.toISOString().slice(0, 10)} aria-label={`${today}, ${dateLabel}`} title={dateLabel}>
        {today}
      </time>
    </li>
    {visibleYears.map(({ year, y }) => <li key={year} className={styles.year} style={{ top: y }}>
      <time dateTime={String(year).padStart(4, "0")}>{year}</time>
    </li>)}
  </ol>;
}

export function CareerGraph({ career, locale, now, selectedKey, onSelect }: { career: CareerContent; locale: Locale; now: number; selectedKey: string; onSelect: (key: string) => void }) {
  const copy = getCopy(locale).career;
  const jobs = useMemo(() => career.jobs ?? [], [career.jobs]);
  const [hovered, setHovered] = useState<string | null>(null);
  const rowButtons = useRef(new Map<string, HTMLButtonElement>());
  const spacing = career.laneSpacing ?? 24;
  const [desktop, mobile] = useMemo(() => [
    layoutCareerRows(jobs, now, { rowHeight: ROW.desktop, top: TOP, maxWidth: MAX_WIDTH.desktop, spacing }),
    layoutCareerRows(jobs, now, { rowHeight: ROW.mobile, top: TOP, maxWidth: MAX_WIDTH.mobile, spacing }),
  ], [jobs, now, spacing]);
  const keys = useMemo(() => jobs.map(careerEntryKey), [jobs]);
  const highlighted = (key: string) => key === selectedKey || key === hovered;

  if (!jobs.length) return null;
  const period = (index: number) => formatCareerPeriod(jobs[index], locale, now);
  const selectFromGraph = (key: string, fromKeyboard = false) => {
    onSelect(key);
    const row = rowButtons.current.get(key);
    if (fromKeyboard) row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };
  const clearPointerFocus = (event: MouseEvent<HTMLElement>) => {
    if (event.detail === 0) return;
    const focused = event.currentTarget.ownerDocument.activeElement;
    if ((focused instanceof HTMLElement || focused instanceof SVGElement)
      && event.currentTarget.contains(focused) && focused.matches(":focus-visible")) focused.blur();
  };
  const rowRef = (key: string) => (element: HTMLButtonElement | null) => { if (element) rowButtons.current.set(key, element); else rowButtons.current.delete(key); };
  const rowEvents = (key: string) => ({ onClick: () => onSelect(key), onMouseEnter: () => setHovered(key), onMouseLeave: () => setHovered(null) });

  return (
    <section id="career" className={styles.section} aria-label={copy.title} tabIndex={0} onClickCapture={clearPointerFocus} style={{ "--career-main": career.mainlineColor || DEFAULT_MAINLINE_COLOR, "--row-desktop": `${ROW.desktop}px`, "--row-mobile": `${ROW.mobile}px`, "--row-top": `${TOP}px`, "--graph-desktop": `${desktop.width}px`, "--graph-mobile": `${mobile.width}px` } as CSSProperties}>
      <div className={styles.grid}>
        <CalendarYears layout={desktop} label={copy.years} locale={locale} now={now} />
        <Graph name="desktop" layout={desktop} jobs={jobs} activeKey={selectedKey} highlighted={highlighted} onSelect={selectFromGraph} onHover={setHovered} className={styles.desktopGraph} accessible={{
          description: copy.intro,
          label: (index) => index === null ? `master: ${copy.mainTitle} · ${copy.mainSubtitle}` : `${jobs[index].branchName}: ${jobs[index].role}, ${jobs[index].company}. ${period(index)}`,
        }} />
        <Graph name="phone" layout={mobile} jobs={jobs} activeKey={selectedKey} highlighted={highlighted} onSelect={onSelect} onHover={setHovered} className={styles.mobileGraph} />
        <div className={styles.rows}>
          <button ref={rowRef(MAIN_KEY)} type="button" data-career-main-row aria-pressed={selectedKey === MAIN_KEY} className={styles.mainRow} {...rowEvents(MAIN_KEY)}>
            <span className={styles.jobTitle}><BranchTag name="master" /><span className={styles.title}>{copy.mainTitle}</span></span>
            <span className={styles.subtitle}>{copy.mainSubtitle}</span>
          </button>
          {desktop.order.map((index) => {
            const job = jobs[index];
            const key = keys[index];
            return <button key={key} ref={rowRef(key)} type="button" data-career-job aria-pressed={selectedKey === key} className={styles.row} style={{ "--desktop-y": `${desktop.rowY[index]}px`, "--phone-y": `${mobile.rowY[index]}px`, "--branch-color": careerBranchColor(job.branchName, job.color) } as CSSProperties} {...rowEvents(key)}>
              <span className={styles.jobTitle}><BranchTag name={job.branchName} color={job.color} /><span className={styles.title}>{job.role}</span></span>
              <CareerEntryMetadata job={job} locale={locale} now={now} className={styles.metadata} compact />
            </button>;
          })}
        </div>
      </div>
    </section>
  );
}
