export type EngineeringMonth = {
  month: string;
  opened: number;
  merged: number;
  publicMerged: number;
  additions: number;
  deletions: number;
};

export type AgentMonth = {
  month: string;
  codexTokens: number | null;
  claudeTokens: number | null;
  mainThreads: number | null;
  agentThreads: number | null;
  claudeSessions: number | null;
  model: string | null;
};

export type ProviderMonth = { month: string; ready: number; failed: number; canceled: number };

export type DeliveryPoint = {
  date: string;
  observedDays: number | null;
  deployments: number | null;
  changes: number | null;
  frequencyPerDay: number | null;
  leadTimeSeconds: number | null;
  classified: number | null;
  changeFailureRate: number | null;
  recoveryTimeSeconds: number | null;
};

export type DeliveryService = {
  providerMonths: ProviderMonth[];
  daily: DeliveryPoint[];
  current90: DeliveryPoint | null;
};

export type ActivityData = {
  version: 1;
  generatedAt: string;
  historicalThrough: string;
  through: string;
  engineering: EngineeringMonth[];
  agents: AgentMonth[];
  unallocatedCodexTokens: number;
  recentCodex: { tokens: number | null; observedAt: string; daily?: { date: string; tokens: number | null }[] } | null;
  services: { website: DeliveryService; notion: DeliveryService };
};

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid activity record");
  return value as Record<string, unknown>;
}

function day(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) throw new Error("Invalid activity date");
  return value;
}

function month(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) throw new Error("Invalid activity month");
  return value;
}

function instant(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/.test(value) || !Number.isFinite(Date.parse(value))) {
    throw new Error("Invalid activity timestamp");
  }
  return value;
}

function count(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error("Invalid activity count");
  return value;
}

function nullableCount(value: unknown): number | null {
  return value === null ? null : count(value);
}

function nullableMetric(value: unknown): number | null {
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new Error("Invalid activity metric");
  return value;
}

function periodRows<T>(value: unknown, parse: (item: Record<string, unknown>) => T, key: (item: T) => string): T[] {
  if (!Array.isArray(value)) throw new Error("Invalid activity series");
  const rows = value.map(item => parse(record(item)));
  const periods = rows.map(key);
  if (periods.some((period, index) => index > 0 && period <= periods[index - 1])) throw new Error("Unordered or duplicate activity period");
  return rows;
}

function parseDeliveryPoint(value: unknown): DeliveryPoint {
  const row = record(value);
  const deployments = nullableCount(row.deployments);
  const classified = nullableCount(row.classified);
  const changeFailureRate = nullableMetric(row.changeFailureRate);
  if ((deployments !== null && classified !== null && classified > deployments) ||
    (changeFailureRate !== null && (changeFailureRate > 1 || !deployments || classified !== deployments))) {
    throw new Error("Invalid delivery classification");
  }
  return {
    date: day(row.date), observedDays: nullableMetric(row.observedDays), deployments, changes: nullableCount(row.changes),
    frequencyPerDay: nullableMetric(row.frequencyPerDay), leadTimeSeconds: nullableMetric(row.leadTimeSeconds), classified,
    changeFailureRate, recoveryTimeSeconds: nullableMetric(row.recoveryTimeSeconds),
  };
}

function parseService(value: unknown): DeliveryService {
  const row = record(value);
  return {
    providerMonths: periodRows(row.providerMonths, item => ({ month: month(item.month), ready: count(item.ready), failed: count(item.failed), canceled: count(item.canceled) }), item => item.month),
    daily: periodRows(row.daily, parseDeliveryPoint, item => item.date),
    current90: row.current90 === null ? null : parseDeliveryPoint(row.current90),
  };
}

/** Project only the aggregate fields that may cross the server/client boundary. */
export function parseActivityData(value: unknown): ActivityData {
  const row = record(value);
  if (row.version !== 1) throw new Error("Unsupported activity data version");
  const historicalThrough = day(row.historicalThrough);
  const through = day(row.through);
  if (historicalThrough > through) throw new Error("Invalid activity coverage");
  const services = record(row.services);
  const recent = row.recentCodex === null ? null : record(row.recentCodex);
  const data: ActivityData = {
    version: 1, generatedAt: instant(row.generatedAt), historicalThrough, through,
    engineering: periodRows(row.engineering, item => {
      const merged = count(item.merged);
      const publicMerged = count(item.publicMerged);
      if (publicMerged > merged) throw new Error("Invalid public PR count");
      return { month: month(item.month), opened: count(item.opened), merged, publicMerged, additions: count(item.additions), deletions: count(item.deletions) };
    }, item => item.month),
    agents: periodRows(row.agents, item => {
      if (item.model !== null && (typeof item.model !== "string" || !/^[a-zA-Z0-9._-]{1,64}$/.test(item.model))) throw new Error("Invalid activity model");
      return { month: month(item.month), codexTokens: nullableCount(item.codexTokens), claudeTokens: nullableCount(item.claudeTokens), mainThreads: nullableCount(item.mainThreads), agentThreads: nullableCount(item.agentThreads), claudeSessions: nullableCount(item.claudeSessions), model: item.model };
    }, item => item.month),
    unallocatedCodexTokens: count(row.unallocatedCodexTokens),
    recentCodex: recent && {
      tokens: nullableCount(recent.tokens), observedAt: instant(recent.observedAt),
      ...(recent.daily === undefined ? {} : { daily: periodRows(recent.daily, item => ({ date: day(item.date), tokens: nullableCount(item.tokens) }), item => item.date) }),
    },
    services: { website: parseService(services.website), notion: parseService(services.notion) },
  };
  if ([...data.engineering, ...data.agents, ...data.services.website.providerMonths, ...data.services.notion.providerMonths].some(item => item.month > through.slice(0, 7)) ||
    [data.services.website, data.services.notion].some(service => service.daily.some(item => item.date > through) || (service.current90 && service.current90.date > through)) ||
    data.recentCodex?.daily?.some(item => item.date > through)) {
    throw new Error("Activity data exceeds coverage date");
  }
  return data;
}
