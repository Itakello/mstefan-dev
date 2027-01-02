import assert from 'node:assert/strict';
import test from 'node:test';
import { CONTEXT, evaluateReceipt, hasRetargetProof, isDependabot, latestRetarget, run } from '../scripts/managed-review/gate.mjs';
const head = 'a'.repeat(40);
function receipt() {
  return { user: { id: 199175422, type: 'Bot' }, performed_via_github_app: { id: 1144995 },
    body: '<!-- codex-pull-request-review-summary -->\n<!-- codex-review-state:v1 ' + JSON.stringify(Object.fromEntries(['code_review', 'security_review'].map((kind) => [kind, { commit_sha: head, status: 'completed', has_any_findings: null }]))) + ' -->' };
}
function pr(number = 1) {
  return { number, user: { id: 1, type: 'User' }, head: { sha: head }, base: { ref: 'master', sha: 'b'.repeat(40) }, draft: false, updated_at: '2026-12-23T12:00:00Z' };
}
function fixture(prs = [pr()]) {
  const writes = [];
  const endpoints = Object.fromEntries(['pulls.list', 'pulls.get', 'issues.listEventsForTimeline', 'issues.listComments', 'repos.listCommitStatusesForRef'].map((key) => [key, key]));
  const data = { 'pulls.list': prs, 'issues.listEventsForTimeline': [], 'issues.listComments': [receipt()], 'repos.listCommitStatusesForRef': [] };
  const github = { rest: { pulls: { list: endpoints['pulls.list'], get: async () => ({ data: prs[0] }) }, issues: { listEventsForTimeline: endpoints['issues.listEventsForTimeline'], listComments: endpoints['issues.listComments'] }, repos: { listCommitStatusesForRef: endpoints['repos.listCommitStatusesForRef'], createCommitStatus: async (value) => writes.push(value) } }, paginate: async (route) => data[route] };
  return { github, context: { repo: { owner: 'o', repo: 'r' }, payload: {}, serverUrl: 'https://github.com', runId: 1 }, core: { warning() {}, setFailed() {} }, data, writes };
}
test('requires both completed reviews on current head, accepting null finding metadata', () => {
  assert.equal(evaluateReceipt([receipt()], head), null);
  assert.ok(evaluateReceipt([receipt()], 'b'.repeat(40)));
  assert.ok(evaluateReceipt([], head));
  assert.ok(evaluateReceipt([receipt(), receipt()], head));
});
test('rejects copied markers, missing App and invalid schema', () => {
  for (const change of [(c) => c.user.id = 1, (c) => c.user.type = 'User', (c) => c.performed_via_github_app = null, (c) => c.body = c.body.replace('state:v1', 'state:v2'), (c) => c.body = c.body.replace('{"code_review"', '{oops'), (c) => c.body += c.body, (c) => c.body = c.body.replace('completed', 'running')]) {
    const comment = receipt(); change(comment); assert.ok(evaluateReceipt([comment], head));
  }
});
test('Dependabot identity requires immutable bot ID and type', () => {
  assert.equal(isDependabot({ user: { id: 49699333, type: 'Bot' } }), true);
  assert.equal(isDependabot({ user: { id: 1, type: 'Bot', login: 'dependabot[bot]' } }), false);
});
test('retarget proof requires current event and Actions publisher', () => {
  const event = { event: 'base_ref_changed', id: 12, created_at: '2026-12-23T11:00:00Z' };
  const proof = { context: 'Codex retarget PR #1', creator: { id: 41898282 }, state: 'success', description: 'Fresh head after retarget 12' };
  assert.equal(latestRetarget([event, { ...event, id: 11, created_at: '2026-12-22T11:00:00Z' }]).id, 12);
  assert.equal(hasRetargetProof(pr(), event, [proof]), true);
  assert.equal(hasRetargetProof(pr(), { ...event, id: 13 }, [proof]), false);
  assert.equal(hasRetargetProof(pr(), event, [{ ...proof, creator: { id: 1 } }]), false);
});
test('reconciles all shared-head PRs before success', async () => {
  const f = fixture([pr(), { ...pr(2), draft: true }]); await run(f);
  assert.equal(f.writes.at(-1).state, 'pending');
  assert.ok(f.writes.every((write) => write.state !== 'success'));
});
test('Dependabot succeeds while a human sharing the head still needs a review', async () => {
  const bot = { ...pr(), user: { id: 49699333, type: 'Bot' } };
  const f = fixture([bot]); f.data['issues.listComments'] = []; await run(f);
  assert.equal(f.writes.at(-1).state, 'success');
  const shared = fixture([bot, pr(2)]); shared.data['issues.listComments'] = []; await run(shared);
  assert.equal(shared.writes.at(-1).state, 'pending');
});
test('API failure after event invalidation leaves pending', async () => {
  const f = fixture(); f.context.payload.pull_request = pr(); f.github.paginate = async () => { throw new Error('API error'); };
  await assert.rejects(run(f), /API error/); assert.equal(f.writes.at(-1).state, 'pending');
});
test('head or base race prevents success', async () => {
  const f = fixture(); let reads = 0;
  const original = f.github.paginate;
  f.github.paginate = async (route) => route === 'pulls.list' && ++reads > 1 ? [{ ...pr(), base: { ref: 'other', sha: 'c'.repeat(40) } }] : original(route);
  await run(f); assert.equal(f.writes.at(-1).state, 'pending');
});
test('sync observer records fresh-head proof after retarget and rejects replay on moved head', async () => {
  const f = fixture(); f.data['issues.listEventsForTimeline'] = [{ event: 'base_ref_changed', id: 12, created_at: '2026-12-23T11:00:00Z' }];
  f.context.eventName = 'pull_request_target'; f.context.payload = { action: 'synchronize', before: 'c'.repeat(40), after: head, pull_request: pr() };
  await run({ ...f, observe: true }); assert.equal(f.writes[0].context, 'Codex retarget PR #1');
  f.writes.length = 0; f.context.payload.pull_request = { ...pr(), head: { sha: 'd'.repeat(40) } };
  await run({ ...f, observe: true }); assert.equal(f.writes.length, 0);
});
test('an unchanged successful result avoids status churn', async () => {
  const f = fixture(); f.data['repos.listCommitStatusesForRef'] = [{ context: CONTEXT, creator: { id: 41898282 }, state: 'success', description: 'Code and Security reviews completed on this commit' }];
  await run(f); assert.equal(f.writes.length, 0);
});
test('receipt deletion during reconciliation leaves pending', async () => {
  const f = fixture(); let reads = 0;
  const original = f.github.paginate;
  f.github.paginate = async (route) => route === 'issues.listComments' && ++reads > 1 ? [] : original(route);
  await run(f); assert.equal(f.writes.at(-1).state, 'pending');
});
test('retarget stays pending until the current head has proof', async () => {
  const f = fixture(); f.data['issues.listEventsForTimeline'] = [{ event: 'base_ref_changed', id: 12, created_at: '2026-12-23T11:00:00Z' }];
  await run(f); assert.equal(f.writes.at(-1).state, 'pending');
});

test('a retargeted Dependabot PR needs a fresh head but no Codex receipt', async () => {
  const bot = { ...pr(), user: { id: 49699333, type: 'Bot' } };
  const f = fixture([bot]);
  f.data['issues.listComments'] = [];
  f.data['issues.listEventsForTimeline'] = [{ event: 'base_ref_changed', id: 12, created_at: '2026-12-23T11:00:00Z' }];
  await run(f);
  assert.equal(f.writes.at(-1).state, 'pending');

  f.context.eventName = 'pull_request_target';
  f.context.payload = { action: 'synchronize', before: 'c'.repeat(40), after: head, pull_request: bot };
  await run({ ...f, observe: true });
  const proof = f.writes.at(-1);
  assert.equal(proof.context, 'Codex retarget PR #1');
  f.data['repos.listCommitStatusesForRef'] = [{ ...proof, creator: { id: 41898282 } }];
  await run(f);
  assert.equal(f.writes.at(-1).context, CONTEXT);
  assert.equal(f.writes.at(-1).state, 'success');
});

test('affected successful head writes pending and success exactly once', async () => {
  const f = fixture(); f.context.payload.pull_request = pr();
  await run(f); assert.deepEqual(f.writes.map((write) => write.state), ['pending', 'success']);
});
test('API failure on unrelated prior green attempts pending and continues', async () => {
  const f = fixture([pr(), { ...pr(2), head: { sha: 'c'.repeat(40) }, user: { id: 49699333, type: 'Bot' } }]);
  f.data['repos.listCommitStatusesForRef'] = [{ context: CONTEXT, creator: { id: 41898282 }, state: 'success', description: 'Code and Security reviews completed on this commit' }];
  const original = f.github.paginate;
  f.github.paginate = async (route, params) => {
    if (route === 'issues.listEventsForTimeline' && params.issue_number === 1) throw new Error('API error');
    return original(route, params);
  };
  await run(f); assert.equal(f.writes[0].sha, head); assert.equal(f.writes[0].state, 'pending');
  assert.equal(f.writes.at(-1).sha, 'c'.repeat(40)); assert.equal(f.writes.at(-1).state, 'success');
});
test('same-second retarget chooses the higher event ID', () => {
  assert.equal(latestRetarget([12, 13].map((id) => ({ event: 'base_ref_changed', id, created_at: '2026-12-23T12:00:00Z' }))).id, 13);
});

test('status history failure invalidates the known head and reports failure', async () => {
  const f = fixture();
  const failures = [];
  f.core.setFailed = (message) => failures.push(message);
  const original = f.github.paginate;
  f.github.paginate = async (route) => {
    if (route === 'repos.listCommitStatusesForRef') throw new Error('Status history unavailable');
    return original(route);
  };
  await run(f);
  assert.deepEqual(f.writes.map(({ sha, state }) => ({ sha, state })), [{ sha: head, state: 'pending' }]);
  assert.equal(failures.length, 1);
  assert.match(failures[0], /Status history unavailable/);
});

test('Dependabot cannot reuse green checks when retarget history is unavailable', async () => {
  const f = fixture([{ ...pr(), user: { id: 49699333, type: 'Bot' } }]);
  f.data['repos.listCommitStatusesForRef'] = [{ context: CONTEXT, state: 'success' }];
  const original = f.github.paginate;
  f.github.paginate = async (route) => {
    if (route === 'issues.listEventsForTimeline') throw new Error('API error');
    return original(route);
  };
  await run(f);
  assert.equal(f.writes.at(-1).state, 'pending');
});
