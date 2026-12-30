const DAY = 86400000;
const MAX_RUNS = 1000;
function ensure(condition, message) { if (!condition) throw new Error(message); }

async function pages(github, endpoint, first, label) {
  const runs = [];
  let total;
  for (let page = 1; page <= 10; page++) {
    const batch = page === 1 ? first : await github(`${endpoint}&per_page=100&page=${page}`);
    ensure(batch && Number.isSafeInteger(batch.total_count) && batch.total_count >= 0 && batch.total_count < MAX_RUNS && Array.isArray(batch.workflow_runs) && batch.workflow_runs.length <= 100, `${label} history missing or truncated`);
    total ??= batch.total_count;
    ensure(total === batch.total_count, `${label} history changed`);
    runs.push(...batch.workflow_runs);
    if (runs.length === total) break;
    ensure(batch.workflow_runs.length === 100 && runs.length < total, `${label} history missing or truncated`);
  }
  ensure(runs.length === total && new Set(runs.map(run => run?.id)).size === total, `${label} history truncated or duplicated`);
  return runs;
}

export async function workflowHistory(github, workflow, now, label, allowNotFound = false) {
  ensure(Number.isFinite(now), 'Invalid budget history clock');
  const start = Math.floor((now - 36 * DAY) / 1000) * 1000;
  const iso = time => new Date(time).toISOString().replace('.000Z', 'Z');
  const endpoint = created => `/actions/workflows/${workflow}/runs?created=${encodeURIComponent(created)}`;
  const full = endpoint(`>=${iso(start)}`);
  const first = await github(`${full}&per_page=100&page=1`, allowNotFound ? { allowNotFound: true } : {});
  if (allowNotFound && first === null) return [];
  if (!(Number.isSafeInteger(first?.total_count) && first.total_count >= MAX_RUNS)) return pages(github, full, first, label);

  // GitHub caps each filtered search at 1,000 runs. Keep the entire waiting lifetime.
  const runs = [];
  for (let window = 0; window < 6; window++) {
    const from = start + window * 6 * DAY;
    const until = window === 5 ? null : from + 6 * DAY;
    const path = endpoint(until === null ? `>=${iso(from)}` : `${iso(from)}..${iso(until - 1000)}`);
    const batch = await pages(github, path, await github(`${path}&per_page=100&page=1`), label);
    ensure(batch.every(run => typeof run.created_at === 'string' && Number.isFinite(Date.parse(run.created_at)) && Date.parse(run.created_at) >= from && (until === null || Date.parse(run.created_at) < until)), `${label} history outside creation window`);
    runs.push(...batch);
  }
  const final = await github(`${full}&per_page=100&page=1`);
  ensure(final?.total_count === first.total_count, `${label} history changed`);
  ensure(runs.length === first.total_count && new Set(runs.map(run => run?.id)).size === runs.length, `${label} history truncated or duplicated`);
  return runs;
}
