export type TimelineJob = { id?: string | null; startDate?: string | null; endDate?: string | null; ongoing?: boolean | null; branchName?: string | null; parentBranchName?: string | null };
export type TimelineEntry = { key: string; index: number; dated: boolean; ongoing: boolean; start: number | null; end: number | null; x: number; forkY: number; headY: number; lane: number; parentKey: string | null; forkX: number; mergeX: number; forkRadius: number; mergeRadius: number; path: string };

export function careerBranchColor(branchName?: string | null, configured?: string | null) {
  switch (branchName?.split("/", 1)[0].toLowerCase()) {
    case "work": return "#d568fc";
    case "education": return "#79c991";
    case "research": return "#f4a55d";
    case "teaching": return "#e886ad";
    default: return configured ?? undefined;
  }
}

function parseDate(value?: string | null): number | null {
  if (!value) return null;
  const parts = /^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/.exec(value);
  const timestamp = Date.parse(value);
  if (!parts || !Number.isFinite(timestamp)) return null;
  const [year, month, day] = parts.slice(1).map(Number);
  const calendar = new Date(`${parts[1]}-${parts[2]}-${parts[3]}T00:00:00Z`);
  return calendar.getUTCFullYear() === year && calendar.getUTCMonth() === month - 1 && calendar.getUTCDate() === day ? timestamp : null;
}

export function careerSpan(job: TimelineJob, now: number) {
  const start = parseDate(job.startDate);
  const ongoing = job.ongoing === true;
  const end = ongoing ? now : parseDate(job.endDate);
  const dated = start !== null && end !== null && end >= start;
  return { ongoing, dated, start: dated ? start : null, end: dated ? end : null };
}

export function formatCareerMonth(value: string | number, locale: "en" | "it") {
  return new Intl.DateTimeFormat(locale, { month: "short", year: "numeric", timeZone: "UTC" }).format(typeof value === "number" ? value : Date.parse(value));
}

export function formatDatedCareerPeriod(job: TimelineJob, locale: "en" | "it", now: number): string | null {
  const { start, end, ongoing } = careerSpan(job, now);
  if (start === null || end === null) return null;
  const monthLabel = (date: number) => formatCareerMonth(date, locale).replace(/^\p{L}/u, (initial) => initial.toLocaleUpperCase(locale));
  return `${monthLabel(start)} – ${ongoing ? (locale === "it" ? "Presente" : "Present") : monthLabel(end)}`;
}

export function formatCareerPeriod(job: TimelineJob, locale: "en" | "it", now: number): string {
  return formatDatedCareerPeriod(job, locale, now) ?? (job.startDate || job.endDate
    ? (locale === "it" ? "Intervallo di date incompleto" : "Date range incomplete")
    : (locale === "it" ? "Date non indicate" : "Dates not provided"));
}

/** Ongoing career entries, newest first. */
export function ongoingCareerEntries<T extends TimelineJob>(jobs: T[], now: number): T[] {
  return careerRowOrder(jobs.map(job => careerSpan(job, now))).map((index) => jobs[index]).filter((job) => job.ongoing === true);
}

function roundedElbow(from: number, to: number, y: number, radius: number): string {
  if (!radius) return `H${to}`;
  const direction = Math.sign(to - from);
  const sweep = direction > 0 ? 1 : 0;
  return `A${radius} ${radius} 0 0 ${sweep} ${from + direction * radius} ${y - radius} H${to - direction * radius} A${radius} ${radius} 0 0 ${1 - sweep} ${to} ${y - 2 * radius}`;
}

/** Orders career entries newest first by end date (ongoing ones first on ties), then by start date; undated ones last. */
function careerRowOrder(spans: ReturnType<typeof careerSpan>[]): number[] {
  return spans.map((span, index) => ({ index, ...span }))
    .sort((a, b) => Number(b.dated) - Number(a.dated) || (b.end ?? 0) - (a.end ?? 0) || Number(b.ongoing) - Number(a.ongoing) || (b.start ?? 0) - (a.start ?? 0) || a.index - b.index)
    .map((row) => row.index);
}

const YEAR_HEIGHT = 132;
const MAX_YEAR_LABELS = 40;

export function monthStart(timestamp: number) {
  const date = new Date(timestamp);
  return new Date(0).setUTCFullYear(date.getUTCFullYear(), date.getUTCMonth(), 1);
}

/** Calendar positions use equal-width months; only crowded cards move away from their markers. */
export function layoutCareerRows(jobs: TimelineJob[], now: number, { rowHeight, top, maxWidth, spacing = 24, position, undated }: { undated?: Map<number, number>; position?: (time: number) => number; rowHeight: number; top: number; maxWidth: number; spacing?: number }) {
  if (!Number.isFinite(now)) throw new Error('A valid current date is required.');
  spacing = Number.isFinite(spacing) ? Math.max(18, Math.min(64, spacing)) : 24;
  const spans = jobs.map((job) => {
    const span = careerSpan(job, now);
    if (span.start === null || span.end === null) return span;
    return { ...span, start: monthStart(span.start), end: span.ongoing ? now : monthStart(span.end) };
  });
  const order = careerRowOrder(spans);
  const dated = spans.filter((span) => span.dated);
  // Plot today at the middle of its UTC date so page loads agree within the day.
  const today = new Date(now).setUTCHours(12, 0, 0, 0);
  const halfDayMs = 12 * 60 * 60 * 1000;
  const latest = Math.max(today, ...dated.filter((span) => !span.ongoing).map((span) => span.end!));
  const latestYear = new Date(latest).getUTCFullYear();
  const earliestYear = new Date(Math.min(now, ...dated.map((span) => span.start!))).getUTCFullYear();
  const step = Math.max(1, Math.ceil((latestYear - earliestYear) / (MAX_YEAR_LABELS - 1)));
  const yearHeight = YEAR_HEIGHT / step;
  const calendarTop = top / 2;
  const calendarOffset = (time: number) => {
    if (time >= today - halfDayMs && time < today + halfDayMs) time = today;
    const date = new Date(time);
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth();
    const start = new Date(0).setUTCFullYear(year, month, 1);
    const next = new Date(0).setUTCFullYear(year, month + 1, 1);
    return (latestYear - year) * yearHeight + (12 - month - (time - start) / (next - start)) * yearHeight / 12;
  };
  const origin = calendarTop - calendarOffset(latest);
  const atYearStart = (year: number) => position ? position(Date.UTC(year, 0)) : origin + (latestYear - year + 1) * yearHeight;
  const atDate = (time: number) => position ? position(time) : origin + calendarOffset(time);
  const todayY = dated.length ? atDate(today) : null;
  const yearMarkers: { year: number; y: number }[] = [];
  if (dated.length) {
    for (let year = latestYear; year >= earliestYear; year -= step) {
      yearMarkers.push({ year, y: atYearStart(year) });
    }
  }
  const calendarBottom = dated.length ? atYearStart(earliestYear) : top;
  const headY: number[] = [];
  const rowY: number[] = [];
  let rowBottom = top;
  for (const index of order) {
    const span = spans[index];
    const anchor = span.dated ? atDate(span.ongoing ? today : span.end!) : undated?.get(index) ?? calendarBottom + rowHeight / 2;
    rowY[index] = Math.max(anchor, rowBottom + rowHeight / 2);
    headY[index] = span.dated ? anchor : rowY[index];
    rowBottom = rowY[index] + rowHeight / 2;
  }
  const height = Math.ceil(Math.max(rowBottom, calendarBottom) + (order.length ? 8 : 0));
  const forkY = spans.map((span) => span.dated ? atDate(span.start!) : height - 4);

  const dates = spans.map((span, index) => ({ key: jobs[index].id ?? `entry-${index}`, index, ...span }));
  const names = new Map<string, number[]>();
  jobs.forEach((job, index) => {
    if (job.branchName) names.set(job.branchName, [...(names.get(job.branchName) ?? []), index]);
  });
  const parents = dates.map((entry, index) => {
    const matches = names.get(jobs[index].parentBranchName ?? '');
    if (!entry.dated || matches?.length !== 1) return null;
    const parent = dates[matches[0]];
    return parent.dated && parent.start! <= entry.start! && parent.end! >= entry.end! ? parent.index : null;
  });
  const cyclic = new Set<number>();
  for (const entry of dates) {
    const chain: number[] = [];
    let index: number | null = entry.index;
    while (index !== null) {
      const seen = chain.indexOf(index);
      if (seen !== -1) {
        chain.slice(seen).forEach((member) => cyclic.add(member));
        break;
      }
      chain.push(index);
      index = parents[index];
    }
  }
  cyclic.forEach((index) => { parents[index] = null; });
  const depthOf = (index: number): number => parents[index] === null ? 0 : 1 + depthOf(parents[index]!);
  const lanes = new Map<number, number>();
  const occupants: typeof dates = [];
  const datedEntries = dates.filter((entry) => entry.dated)
    .sort((a, b) => a.start! - b.start! || depthOf(a.index) - depthOf(b.index) || b.end! - a.end! || a.key.localeCompare(b.key) || a.index - b.index);
  for (const entry of datedEntries) {
    let lane = parents[entry.index] === null ? 1 : lanes.get(parents[entry.index]!)! + 1;
    // A completed branch can hand its lane to the next one at the same month boundary.
    while (occupants[lane]) {
      const previous = occupants[lane];
      if (!previous.ongoing && previous.end! <= entry.start! && previous.start !== entry.start) break;
      lane++;
    }
    lanes.set(entry.index, lane);
    occupants[lane] = entry;
  }
  // Undated entries span to the bottom of the graph, so they take their own lanes beyond every dated one.
  const datedLanes = Math.max(0, ...lanes.values());
  dates.filter((entry) => !entry.dated).sort((a, b) => a.key.localeCompare(b.key) || a.index - b.index)
    .forEach((entry, index) => lanes.set(entry.index, datedLanes + index + 1));
  const laneCount = Math.max(1, ...lanes.values());

  const width = Math.min(maxWidth, 32 + laneCount * spacing);
  const mainX = Math.min(12, width / 2);
  spacing = Math.min(spacing, (width - mainX - 12) / laneCount);
  const entries: TimelineEntry[] = dates.map((entry) => ({
    ...entry,
    lane: lanes.get(entry.index)!,
    parentKey: parents[entry.index] === null ? null : dates[parents[entry.index]!].key,
    x: mainX + lanes.get(entry.index)! * spacing,
    headY: headY[entry.index],
    forkY: forkY[entry.index],
    forkX: mainX, mergeX: mainX, forkRadius: 0, mergeRadius: 0, path: '',
  }));

  const anchorOwner = (index: number | null, timestamp: number): number | null => {
    if (index === null) return null;
    const entry = entries[index];
    return timestamp === entry.start || (!entry.ongoing && timestamp === entry.end) ? anchorOwner(parents[index], timestamp) : index;
  };
  const attachmentLimits = entries.map(() => ({ fork: Infinity, merge: Infinity }));
  const groups = new Map<string, TimelineEntry[]>();
  const groupKey = (entry: TimelineEntry, action: 'fork' | 'merge') => `${action}:${action === 'fork' ? entry.forkX : entry.mergeX}:${action === 'fork' ? entry.start : entry.end}`;
  for (const entry of entries) {
    if (!entry.dated) continue;
    if (entry.ongoing) entry.mergeX = entry.x;
    for (const action of ['fork', 'merge'] as const) {
      if (action === 'merge' && entry.ongoing) continue;
      const owner = anchorOwner(parents[entry.index], action === 'fork' ? entry.start! : entry.end!);
      const x = owner === null ? mainX : entries[owner].x;
      if (action === 'fork') entry.forkX = x;
      else entry.mergeX = x;
      if (owner !== null) {
        const y = action === 'fork' ? entry.forkY : entry.headY;
        const parent = entries[owner];
        attachmentLimits[owner].fork = Math.min(attachmentLimits[owner].fork, (parent.forkY - y) / 2);
        attachmentLimits[owner].merge = Math.min(attachmentLimits[owner].merge, (y - parent.headY) / 2);
      }
      const key = groupKey(entry, action);
      groups.set(key, [...(groups.get(key) ?? []), entry]);
    }
  }
  for (const entry of entries) {
    if (entry.dated) {
      for (const action of ['fork', 'merge'] as const) {
        if (action === 'merge' && entry.ongoing) continue;
        const radius = Math.max(0, Math.min(8, spacing / 3, ...groups.get(groupKey(entry, action))!.map((member) => Math.min(
          Math.abs(member.x - (action === 'fork' ? member.forkX : member.mergeX)) / 2,
          (member.forkY - member.headY) / 4,
          attachmentLimits[member.index][action],
        ))));
        if (action === 'fork') entry.forkRadius = radius;
        else entry.mergeRadius = radius;
      }
      const fork = `M${entry.forkX} ${entry.forkY} ${roundedElbow(entry.forkX, entry.x, entry.forkY, entry.forkRadius)}`;
      entry.path = entry.ongoing ? `${fork} V${entry.headY}`
        : `${fork} V${entry.headY + 2 * entry.mergeRadius} ${roundedElbow(entry.x, entry.mergeX, entry.headY + 2 * entry.mergeRadius, entry.mergeRadius)}`;
    } else {
      entry.forkRadius = Math.min(8, spacing / 3, (entry.forkY - entry.headY) / 2);
      entry.path = `M${mainX} ${entry.forkY} ${roundedElbow(mainX, entry.x, entry.forkY, entry.forkRadius)} V${entry.headY}`;
    }
  }
  return { entries, width, height, mainX, order, spacing, yearMarkers, calendarTop, todayY, rowY };
}
