type Group = { key: string; types: readonly { value: string }[] };

function typeKeys(group: Group) {
  return group.types.map(type => `${group.key}:${type.value}`);
}

function normalize(groups: readonly Group[], selected: Set<string>) {
  const filters = groups.flatMap(group => {
    const keys = typeKeys(group);
    if (selected.has(group.key) || (keys.length > 1 && keys.every(key => selected.has(key)))) return [group.key];
    return keys.filter(key => selected.has(key));
  });
  return groups.every(group => filters.includes(group.key)) ? [] : filters;
}

export function readJourneyFilters(params: Pick<URLSearchParams, "get" | "getAll">, groups: readonly Group[]) {
  const filters = params.getAll("show");
  const type = params.get("type");
  if (filters.length === 1 && type) {
    const group = groups.find(group => group.key === filters[0]);
    if (group?.types.some(item => item.value === type)) return [`${group.key}:${type}`];
  }
  return normalize(groups, new Set(filters));
}

export function writeJourneyFilters(params: URLSearchParams, filters: readonly string[]) {
  params.delete("show");
  params.delete("type");
  if (filters.length === 1) {
    const [group, type] = filters[0].split(":");
    params.set("show", group);
    if (type) params.set("type", type);
  } else {
    for (const filter of filters) params.append("show", filter);
  }
}

export function toggleJourneyFilter(groups: readonly Group[], filters: readonly string[], group: Group, type?: string) {
  const selected = new Set(filters);
  const whole = selected.delete(group.key);
  const keys = typeKeys(group);
  if (!type) {
    for (const key of keys) selected.delete(key);
    if (filterState(filters, group) !== true) selected.add(group.key);
  } else {
    if (whole) for (const key of keys) selected.add(key);
    const key = `${group.key}:${type}`;
    if (!selected.delete(key)) selected.add(key);
  }
  return normalize(groups, selected);
}

export function filterState(filters: readonly string[], group: Group, type?: string) {
  if (filters.includes(group.key)) return true;
  if (type) return filters.includes(`${group.key}:${type}`);
  const keys = typeKeys(group);
  if (!keys.some(key => filters.includes(key))) return false;
  return keys.every(key => filters.includes(key)) ? true : "mixed";
}

export function matchesJourneyFilters(filters: readonly string[], row: {
  job?: { branchName?: string | null } | null;
  project?: { type?: string | null } | null;
}) {
  const { job, project } = row;
  return !filters.length ||
    Boolean(job && (filters.includes("experience") || filters.includes(`experience:${job.branchName?.split("/")[0]}`))) ||
    Boolean(project && (filters.includes("work") || filters.includes(`work:${project.type?.toLowerCase()}`)));
}
