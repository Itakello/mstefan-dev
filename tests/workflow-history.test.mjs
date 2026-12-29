import test from 'node:test';
import assert from 'node:assert/strict';
import { workflowHistory } from '../scripts/visual-review/workflow-history.mjs';
import { explorationReservations, EXPLORATION_STEP } from '../scripts/visual-review/exploration-budget.mjs';
import { paidAttempts, PAID_STEP } from '../scripts/visual-review/ai-review.mjs';

const DAY = 86400000;
const now = Date.parse('2026-12-29T21:00:00.123Z');
const start = Math.floor((now - 36 * DAY) / 1000) * 1000;
const recent = new Date(now - 1000).toISOString();
const old = new Date(now - 2 * DAY).toISOString();
const run = (id, created) => ({ id, created_at: new Date(created).toISOString(), updated_at: old, status: 'completed', conclusion: 'success' });
const runs = Array.from({ length: 1015 }, (_, i) => run(i + 1, start + Math.floor(i / 170) * 6 * DAY));

function provider(data, calls = [], mutate = batch => batch) {
  return async path => {
    const url = new URL('https://example.invalid' + path);
    calls.push(url);
    const query = url.searchParams.get('created');
    const [from, to] = query.startsWith('>=') ? [query.slice(2), null] : query.split('..');
    const found = data.filter(row => Date.parse(row.created_at) >= Date.parse(from) && (!to || Date.parse(row.created_at) <= Date.parse(to)));
    const page = Number(url.searchParams.get('page'));
    return mutate({ total_count: found.length, workflow_runs: found.slice((page - 1) * 100, page * 100) }, url);
  };
}

test('more than 1000 runs use six complete disjoint creation windows', async () => {
  const calls = [];
  assert.deepEqual(await workflowHistory(provider(runs, calls), 'example.yml', now, 'Budget'), runs);
  const windows = calls.filter(url => url.searchParams.get('page') === '1').slice(1).map(url => url.searchParams.get('created'));
  assert.equal(windows.length, 7);
  windows.pop();
  assert.equal(windows[0], '2026-11-23T21:00:00Z..2026-11-29T20:59:59Z');
  assert.equal(windows.at(-1), '>=2026-12-23T21:00:00Z');
  for (let i = 1; i < windows.length; i++) assert.equal(Date.parse(windows[i].replace('>=', '').split('..')[0]) - Date.parse(windows[i - 1].split('..')[1]), 1000);
  assert.ok(calls.some(url => url.searchParams.get('page') === '2'));
});

test('range boundaries include adjacent seconds and the captured clock second', async () => {
  const data = [...runs, run(2000, start + 6 * DAY - 1000), run(2001, start + 6 * DAY), run(2002, Math.floor(now / 1000) * 1000)];
  const result = await workflowHistory(provider(data), 'example.yml', now, 'Budget');
  assert.deepEqual(new Set(result.map(row => row.id)), new Set(data.map(row => row.id)));
});

test('split queries reject duplicate identities, out-of-range rows and truncated pages', async () => {
  for (const mutate of [
    (batch, url) => url.searchParams.get('created').includes('..') ? { ...batch, workflow_runs: batch.workflow_runs.map((row, i) => i === 0 ? { ...row, created_at: recent } : row) } : batch,
    (batch, url) => url.searchParams.get('created').includes('..') ? { ...batch, total_count: 1001 } : batch,
    (batch, url) => url.searchParams.get('created').includes('..') ? { ...batch, workflow_runs: batch.workflow_runs.slice(0, 50) } : batch,
  ]) await assert.rejects(workflowHistory(provider(runs, [], mutate), 'example.yml', now, 'Budget'), /history/);
  await assert.rejects(workflowHistory(provider(runs.map(row => row.id === 171 ? { ...row, id: 1 } : row)), 'example.yml', now, 'Budget'), /duplicated/);
});

test('changing totals between pages remain blocked after partitioning', async () => {
  const api = provider(runs, [], (batch, url) => url.searchParams.get('page') === '2' ? { ...batch, total_count: batch.total_count + 1 } : batch);
  await assert.rejects(workflowHistory(api, 'example.yml', now, 'Budget'), /changed/);
});

test('old queued runs with recent reservations count in both budget lanes', async () => {
  const history = runs.map(row => row.id === 1 ? { ...row, updated_at: recent } : row);
  for (const [read, workflow, step] of [[explorationReservations, 'codex-ui-exploration.yml', EXPLORATION_STEP], [paidAttempts, 'ai-visual-review.yml', PAID_STEP + ' (180050 microUSD)']]) {
    const api = provider(history);
    const seen = [];
    const result = await read(async path => {
      if (path.includes('/workflows/')) { assert.ok(path.includes(workflow)); return api(path); }
      seen.push(path);
      return { total_count: 1, jobs: [{ id: 10, run_attempt: 1, steps: [{ name: step, number: 1, status: 'in_progress', conclusion: null, started_at: recent }] }] };
    }, now);
    assert.equal(result.count, 1);
    assert.equal(result.microUsd, read === paidAttempts ? 180050 : 2000000);
    assert.equal(seen.length, 1);
    assert.match(seen[0], /runs\/1\/jobs/);
  }
});

test('exactly 1000 results also partition so an API cap cannot imply completeness', async () => {
  const calls = [];
  assert.equal((await workflowHistory(provider(runs.slice(0, 1000), calls), 'example.yml', now, 'Budget')).length, 1000);
  assert.equal(calls.filter(url => url.searchParams.get('page') === '1').length, 8);
  await assert.rejects(workflowHistory(provider(Array.from({ length: 1000 }, (_, i) => run(i + 1, start))), 'example.yml', now, 'Budget'), /truncated/);
});

test('cross-window omissions and concurrent new runs fail closed', async () => {
  const missing = provider(runs, [], (batch, url) => url.searchParams.get('created').startsWith('>=2026-12-23') ? { total_count: 0, workflow_runs: [] } : batch);
  await assert.rejects(workflowHistory(missing, 'example.yml', now, 'Budget'), /truncated/);
  let fullQueries = 0;
  const changing = provider(runs, [], (batch, url) => {
    if (url.searchParams.get('created') === '>=2026-11-23T21:00:00Z' && ++fullQueries === 2) return { ...batch, total_count: batch.total_count + 1 };
    return batch;
  });
  await assert.rejects(workflowHistory(changing, 'example.yml', now, 'Budget'), /changed/);
});
