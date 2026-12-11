import assert from 'node:assert/strict';
import { test } from 'node:test';
import { careerBranchColor, formatCareerPeriod, formatDatedCareerPeriod, layoutCareerRows, ongoingCareerEntries } from '../lib/career-timeline';

const now = Date.parse('2026-09-29T00:00:00Z');
const date = (month: number) => `2024-${String(month).padStart(2, '0')}-01`;
const job = (id: string, start: number, end: number, parentBranchName?: string) => ({ id, branchName: id, startDate: date(start), endDate: date(end), parentBranchName });
const layout = (jobs: Parameters<typeof layoutCareerRows>[0], options: Partial<Parameters<typeof layoutCareerRows>[2]> = {}) =>
  layoutCareerRows(jobs, now, { rowHeight: 100, top: 60, maxWidth: 400, ...options });
const byKey = (result: ReturnType<typeof layoutCareerRows>, key: string) => result.entries.find((entry) => entry.key === key)!;

test('rows sort newest first without overlapping and the mainline stays on the left', () => {
  const result = layout([
    { id: 'bachelor', branchName: 'bachelor', startDate: '2019-09-01', endDate: '2022-09-01' },
    { id: 'job', branchName: 'job', startDate: '2025-10-01', ongoing: true },
    { id: 'master', branchName: 'master-degree', startDate: '2022-09-01', endDate: '2025-03-01' },
    { id: 'thesis', branchName: 'thesis', parentBranchName: 'master-degree', startDate: '2024-09-01', endDate: '2024-12-01' },
    { id: 'undated', branchName: 'undated' },
  ]);
  assert.deepEqual(result.order, [1, 2, 3, 0, 4]);
  assert.equal(byKey(result, 'bachelor').lane, 1);
  assert.equal(byKey(result, 'master').lane, 1);
  result.order.slice(1).forEach((index, row) => assert.ok(result.rowY[index] - result.rowY[result.order[row]] >= 100 - 1e-9));
  assert.ok(result.height >= result.rowY[result.order.at(-1)!] + 50);
  for (const entry of result.entries) {
    assert.ok(entry.forkY > entry.headY, `${entry.key} forks below its head`);
    assert.ok(entry.forkY <= result.height);
    assert.ok(entry.x > result.mainX && entry.x <= result.width, `${entry.key} lane sits right of the mainline`);
    assert.doesNotMatch(entry.path, /NaN|Infinity/, entry.key);
  }
  assert.equal(byKey(result, 'thesis').parentKey, 'master');
  assert.ok(byKey(result, 'thesis').x > byKey(result, 'master').x, 'a nested branch takes a lane beside its parent');
  assert.deepEqual(result, layout([
    { id: 'bachelor', branchName: 'bachelor', startDate: '2019-09-01', endDate: '2022-09-01' },
    { id: 'job', branchName: 'job', startDate: '2025-10-01', ongoing: true },
    { id: 'master', branchName: 'master-degree', startDate: '2022-09-01', endDate: '2025-03-01' },
    { id: 'thesis', branchName: 'thesis', parentBranchName: 'master-degree', startDate: '2024-09-01', endDate: '2024-12-01' },
    { id: 'undated', branchName: 'undated' },
  ]), 'layout is deterministic');
});

test('later starts fork higher than earlier starts, between the rows their dates fall between', () => {
  const result = layout([job('old', 1, 3), job('new', 6, 9)]);
  const [old, recent] = result.entries;
  assert.ok(recent.headY < old.headY);
  assert.ok(recent.forkY < old.forkY);
  assert.ok(recent.forkY <= old.headY, 'a branch that starts after another ended forks above that row');
});

test('overlapping experiences take separate lanes and later ones reuse the smallest free lane', () => {
  const result = layout([job('a', 1, 4), job('b', 2, 6), job('c', 7, 9)]);
  assert.notEqual(byKey(result, 'a').lane, byKey(result, 'b').lane);
  assert.equal(byKey(result, 'c').lane, 1);
});

test('lane handoffs use calendar months without changing recorded days', () => {
  const bachelor = { ...job('bachelor', 1, 9), endDate: '2024-09-30' };
  const master = { ...job('master', 9, 12), startDate: '2024-09-03' };
  const [first, second, overlap] = layout([bachelor, master, job('overlap', 8, 10)]).entries;
  assert.equal(first.lane, 1);
  assert.equal(second.lane, 1);
  assert.equal(first.headY, second.forkY);
  assert.notEqual(overlap.lane, first.lane);
  assert.equal(bachelor.endDate, '2024-09-30');
  assert.equal(master.startDate, '2024-09-03');
});

test('two experiences contained in one month still get distinct lanes', () => {
  const [first, second] = layout([job('first', 9, 9), job('second', 9, 9)]).entries;
  assert.notEqual(first.lane, second.lane);
});

test('nested branches resolve names regardless of order and sit farther from the mainline than their parent', () => {
  const result = layout([job('child', 3, 5, 'parent'), job('parent', 2, 8), job('grandchild', 3, 4, 'child')]);
  const [child, parent, grandchild] = result.entries;
  assert.equal(child.parentKey, 'parent');
  assert.equal(grandchild.parentKey, 'child');
  assert.ok(parent.lane < child.lane && child.lane < grandchild.lane);
  assert.equal(child.forkX, parent.x);
  assert.equal(child.mergeX, parent.x);
});

test('missing, ambiguous, self-referencing, cyclic and out-of-range parents fall back to main', () => {
  const result = layout([
    job('missing', 2, 8, 'absent'), job('self', 2, 8, 'self'),
    job('cycle-a', 2, 8, 'cycle-b'), job('cycle-b', 2, 8, 'cycle-a'),
    job('parent', 3, 7), job('outside', 2, 8, 'parent'),
    job('duplicate', 1, 9), { ...job('other', 1, 9), branchName: 'duplicate' },
    job('ambiguous', 2, 8, 'duplicate'), { id: 'undated-parent', branchName: 'undated-parent' },
    job('dated-child', 2, 8, 'undated-parent'),
  ]);
  for (const key of ['missing', 'self', 'cycle-a', 'cycle-b', 'outside', 'ambiguous', 'dated-child']) {
    const entry = byKey(result, key);
    assert.equal(entry.parentKey, null, key);
    assert.equal(entry.forkX, result.mainX, key);
    assert.equal(entry.mergeX, result.mainX, key);
    assert.doesNotMatch(entry.path, /NaN|Infinity/, key);
  }
});

test('undated and malformed entries come last with distinct lanes and an open branch', () => {
  const result = layout([
    { id: 'undated-b' }, { id: 'malformed', startDate: '2024-02-30', endDate: '2025-01-01' },
    job('dated', 1, 4), { id: 'undated-a' },
  ]);
  assert.equal(result.order[0], 2);
  const undated = result.entries.filter((entry) => !entry.dated);
  assert.equal(undated.length, 3);
  assert.equal(new Set(undated.map((entry) => entry.lane)).size, 3);
  for (const entry of undated) assert.match(entry.path, new RegExp(`V${entry.headY}$`));
});

test('ongoing experiences stay open at their head and nested completed children return to the ongoing lane', () => {
  const result = layout([
    { id: 'job', branchName: 'job', startDate: '2024-01-01', ongoing: true },
    { id: 'project', branchName: 'project', parentBranchName: 'job', startDate: '2024-03-01', endDate: '2024-06-01' },
  ]);
  const [ongoing, project] = result.entries;
  assert.equal(ongoing.mergeX, ongoing.x);
  assert.match(ongoing.path, new RegExp(`V${ongoing.headY}$`));
  assert.equal(project.mergeX, ongoing.x);
});

test('ongoing entries list every active branch newest first', () => {
  const jobs = [
    { id: 'old', startDate: '2020-01-01', ongoing: true },
    { id: 'done', startDate: '2021-01-01', endDate: '2022-01-01' },
    { id: 'new', startDate: '2025-01-01', ongoing: true },
    { id: 'undated', ongoing: true },
  ];
  assert.deepEqual(ongoingCareerEntries(jobs, now).map((entry) => entry.id), ['new', 'old', 'undated']);
});

test('the width follows the lanes up to a maximum, and spacing clamps safely', () => {
  const jobs = [job('a', 1, 9), job('b', 2, 8), job('c', 3, 7)];
  const wide = layout(jobs, { maxWidth: 400, spacing: 24 });
  const narrow = layout(jobs, { maxWidth: 400, spacing: 18 });
  assert.equal(wide.width, 32 + 3 * 24);
  assert.ok(narrow.width < wide.width);
  const rail = layout(jobs, { maxWidth: 28 });
  assert.equal(rail.width, 28);
  for (const entry of rail.entries) assert.ok(entry.x <= rail.width && entry.x > rail.mainX);
  for (const spacing of [Number.NaN, -1, 1000]) {
    for (const entry of layout(jobs, { spacing }).entries) assert.doesNotMatch(entry.path, /NaN|Infinity/);
  }
  assert.throws(() => layoutCareerRows(jobs, Number.NaN, { rowHeight: 100, top: 60, maxWidth: 400 }));
});

test('story and timeline periods share dates and give missing dates different treatment', () => {
  const now = Date.parse('2026-10-13');
  assert.equal(formatCareerPeriod({ startDate: '2022-09-01', endDate: '2024-07-01' }, 'en', now), 'Sep 2022 – Jul 2024');
  assert.equal(formatCareerPeriod({ startDate: '2022-09-01', endDate: '2024-07-01' }, 'it', now), 'Set 2022 – Lug 2024');
  assert.equal(formatCareerPeriod({ startDate: '2022-09-01', ongoing: true, endDate: '2020-01-01' }, 'it', now), 'Set 2022 – Presente');
  assert.equal(formatCareerPeriod({}, 'en', now), 'Dates not provided');
  assert.equal(formatDatedCareerPeriod({ startDate: '2022-09-01', endDate: '2024-07-01' }, 'en', now), 'Sep 2022 – Jul 2024');
  assert.equal(formatDatedCareerPeriod({ startDate: '2024-07-01', endDate: '2024-12-01' }, 'en', now), 'Jul 2024 – Dec 2024');
  assert.equal(formatDatedCareerPeriod({ startDate: '2024-07-01', ongoing: true }, 'en', now), 'Jul 2024 – Present');
  assert.equal(formatDatedCareerPeriod({ startDate: '2024-07-01', ongoing: true }, 'it', now), 'Lug 2024 – Presente');
  assert.equal(formatDatedCareerPeriod({}, 'en', now), null);
  for (const job of [{ startDate: '2024-02-30', endDate: '2025-01-01' }, { startDate: '2024-01-01' }, { startDate: '2025-01-01', endDate: '2024-01-01' }]) {
    assert.equal(formatCareerPeriod(job, 'en', now), 'Date range incomplete');
    assert.equal(formatDatedCareerPeriod(job, 'en', now), null);
  }
});

test('a nested branch still ongoing above its ongoing parent forks where the parent lane is drawn', () => {
  const result = layout([
    { id: 'parent', branchName: 'parent', startDate: '2024-01-01', ongoing: true },
    { id: 'child', branchName: 'child', parentBranchName: 'parent', startDate: '2025-01-01', ongoing: true },
  ]);
  const [parent, child] = result.entries;
  assert.equal(child.parentKey, 'parent');
  assert.equal(child.forkX, parent.x);
  assert.ok(child.forkY > parent.headY && child.forkY < parent.forkY, 'the fork lies on the drawn part of the parent lane');
});

test('undated entries never share a lane with dated branches', () => {
  const result = layout([
    { id: 'dated', branchName: 'dated', startDate: '2020-01-01', ongoing: true },
    { id: 'undated', branchName: 'undated', ongoing: true },
  ]);
  const [dated, undated] = result.entries;
  assert.ok(undated.lane > dated.lane);
  assert.notEqual(undated.x, dated.x);
});

test('a completed nested branch forks on the drawn part of its ongoing parent lane', () => {
  const result = layout([
    { id: 'parent', branchName: 'parent', startDate: '2024-01-01', ongoing: true },
    { id: 'child', branchName: 'child', parentBranchName: 'parent', startDate: '2024-02-01', endDate: '2024-03-01' },
  ], { maxWidth: 160 });
  const [parent, child] = result.entries;
  assert.equal(child.forkX, parent.x);
  assert.ok(child.forkY > parent.headY && child.forkY < parent.forkY, 'the child fork lies between the parent head and fork');
  assert.ok(child.headY > parent.headY && child.headY < parent.forkY, 'the child head lies on the parent lane');
  assert.ok(parent.forkY <= result.height);
});

test('branches starting the same day from the same lane share one junction even when one has nested children', () => {
  const result = layout([job('b', 1, 9), job('c', 1, 6), job('d', 2, 4, 'b')]);
  const [b, c, d] = result.entries;
  assert.equal(b.forkY, c.forkY);
  assert.ok(d.forkY < b.forkY && d.forkY > b.headY);
});

test('a child starting the same day as its parent forks at the parent junction', () => {
  const result = layout([job('parent', 2, 9), job('same', 2, 7, 'parent'), job('later', 4, 6, 'parent')]);
  const [parent, same] = result.entries;
  assert.equal(same.forkY, parent.forkY);
  assert.equal(same.forkX, result.mainX);
});

test('an ongoing parent stays above a completed child that ends today', () => {
  const today = Date.parse('2024-03-01');
  const result = layoutCareerRows([
    { id: 'parent', branchName: 'parent', startDate: '2024-01-01', ongoing: true },
    { id: 'child', branchName: 'child', parentBranchName: 'parent', startDate: '2024-02-01', endDate: '2024-03-01' },
  ], today, { rowHeight: 100, top: 60, maxWidth: 160 });
  const [parent, child] = result.entries;
  assert.deepEqual(result.order, [0, 1]);
  assert.equal(child.headY, parent.headY, 'identical dates share a calendar coordinate');
  assert.ok(child.forkY < parent.forkY);
  assert.equal(result.rowY[child.index] - result.rowY[parent.index], 100);
});

test('the fitted lane spacing is reported so hit areas can stay within one lane', () => {
  const jobs = Array.from({ length: 6 }, (_, index) => ({ id: `b${index}`, branchName: `b${index}`, startDate: '2020-01-01', ongoing: true }));
  const rail = layout(jobs, { maxWidth: 56 });
  const lanes = [...new Set(rail.entries.map((entry) => entry.x))].sort((a, b) => a - b);
  for (let i = 1; i < lanes.length; i++) assert.ok(lanes[i] - lanes[i - 1] >= rail.spacing - 1e-9);
  assert.ok(rail.spacing < 14);
});

test('the calendar rail shows all years in a normal span, including gaps between unrelated experiences', () => {
  const result = layout([
    { id: 'later', startDate: '2024-06-01', endDate: '2025-03-01' },
    { id: 'earlier', startDate: '2019-08-01', endDate: '2020-02-01' },
    { id: 'unknown', startDate: '1997-01-01' },
  ]);
  assert.deepEqual(result.yearMarkers.map(({ year }) => year), [2026, 2025, 2024, 2023, 2022, 2021, 2020, 2019]);
  const stride = result.yearMarkers[1].y - result.yearMarkers[0].y;
  result.yearMarkers.slice(1).forEach(({ y }, index) => assert.ok(Math.abs(y - result.yearMarkers[index].y - stride) < 1e-8));
  assert.ok(result.yearMarkers.at(-1)!.y < result.height);
});

test('the year rail includes the current year for ongoing work and hides unverified spans', () => {
  const current = layout([{ id: 'current', startDate: '2024-01-01', ongoing: true }]);
  assert.deepEqual(current.yearMarkers.map(({ year }) => year), [2026, 2025, 2024]);
  assert.deepEqual(layout([{ id: 'unknown', startDate: '2021-01-01' }, { id: 'invalid', startDate: '2020-02-31', endDate: '2021-01-01' }]).yearMarkers, []);
});

test('long single-row careers thin regular year ticks without dropping the latest year', () => {
  const result = layout([{ id: 'long', startDate: '1931-12-29', endDate: '2020-01-01' }]);
  assert.equal(result.yearMarkers[0].year, 2026);
  assert.equal(result.yearMarkers.at(-1)!.year, 1933);
  assert.ok(result.yearMarkers.length <= 40);
  result.yearMarkers.slice(1).forEach(({ y }, index) => assert.ok(y - result.yearMarkers[index].y >= 18));
});

test('today starts the visible calendar when every job has ended', () => {
  const result = layoutCareerRows([
    { id: 'closed', startDate: '2025-01-01', endDate: '2026-11-09' },
  ], Date.parse('2026-12-10T00:00:00Z'), { rowHeight: 100, top: 60, maxWidth: 400 });

  assert.equal(result.todayY, 30);
  assert.equal(result.todayY, result.calendarTop);
  assert.ok(result.yearMarkers[0].y > result.calendarTop);
  assert.ok(result.entries[0].headY > result.todayY!);
  assert.deepEqual(result.yearMarkers[1], { year: 2025, y: result.entries[0].forkY });
});

test('separate loads on the same date share calendar coordinates', () => {
  const settings = { rowHeight: 100, top: 64, maxWidth: 400 };
  const jobs = [
    { id: 'closed', startDate: '2025-01-01', endDate: '2026-11-09' },
    { id: 'ongoing', startDate: '2026-12-01', ongoing: true },
  ];
  const morning = layoutCareerRows(jobs, Date.parse('2026-12-10T01:00:00Z'), settings);
  const night = layoutCareerRows(jobs, Date.parse('2026-12-10T23:00:00Z'), settings);

  assert.equal(morning.todayY, night.todayY);
  assert.deepEqual(morning.yearMarkers, night.yearMarkers);
  assert.deepEqual(morning.entries.map(({ path }) => path), night.entries.map(({ path }) => path));
});

test('equal research endpoints share the calendar height while their cards stay readable', () => {
  const result = layout([
    job('master', 1, 12),
    job('first', 2, 8, 'master'),
    job('second', 8, 11, 'master'),
  ]);

  assert.equal(byKey(result, 'first').headY, byKey(result, 'second').forkY);
  assert.notEqual(result.rowY[1], result.rowY[2]);
});

test('two nearby dated endpoints stay one month apart while their cards get full row spacing', () => {
  const result = layout([
    { id: 'later', startDate: '2023-01-01', endDate: '2024-06-01' },
    { id: 'earlier', startDate: '2023-01-01', endDate: '2024-05-01' },
  ]);
  const monthHeight = (result.yearMarkers[1].y - result.yearMarkers[0].y) / 12;
  assert.ok(Math.abs(result.entries[1].headY - result.entries[0].headY - monthHeight) < 1e-8);
  assert.equal(result.rowY[1] - result.rowY[0], 100);
  assert.ok(result.rowY[1] > result.entries[1].headY);
  assert.equal(result.entries[0].forkY, result.entries[1].forkY);
});

test('known career tracks share category colors; custom branch types retain their configured color', () => {
  assert.equal(careerBranchColor('work/amazon', '#000000'), '#d568fc');
  assert.equal(careerBranchColor('work/trento-internship', '#62d5de'), '#d568fc');
  assert.equal(careerBranchColor('education/trento-master', '#f3d76d'), '#79c991');
  assert.equal(careerBranchColor('research/amsterdam'), '#f4a55d');
  assert.equal(careerBranchColor('teaching/competitive-programming'), '#e886ad');
  assert.equal(careerBranchColor('community/volunteering', '#123456'), '#123456');
  assert.equal(careerBranchColor('master', '#25b8f3'), '#25b8f3');
});
