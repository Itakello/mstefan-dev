import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deploymentDecision, deployedBaseline, pushDecision, sameRuntimeInputs } from './runtime-inputs.mjs';

const head = 'a'.repeat(40), before = 'b'.repeat(40), runtime = 'c'.repeat(40), fix = 'd'.repeat(40);
const repo = { id: 1036248352, full_name: 'mstefan-dev/mstefan-dev' };
const run = (id, sha, workflow, event, display_title = '') => ({ id, path: `.github/workflows/${workflow}`, event, head_branch: 'master', head_sha: sha,
  status: 'completed', conclusion: 'success', repository: repo, head_repository: repo, display_title });
const ci = run(20, head, 'ci.yml', 'push');
const oldCi = run(11, before, 'ci.yml', 'push');
const legacy = run(10, before, 'deploy-mstefan.yml', 'workflow_run', 'Deploy mstefan.dev');
const modern = run(12, runtime, 'deploy-mstefan.yml', 'workflow_run', `deploy-${runtime}-ci-21`);
const modernCi = run(21, runtime, 'ci.yml', 'push');
const noop = run(13, head, 'deploy-mstefan.yml', 'workflow_run', `deploy-${head}-ci-20`);
const step = (name, conclusion = 'success') => ({ name, conclusion });
const options = { bootstrap: before };

function evidence({ history = [legacy], changed = false, pushBefore = before, mutate = value => value, recovery = false } = {}) {
  const calls = [];
  const deployJob = (source, steps) => ({ total_count: 1, jobs: [{ name: 'deploy', run_id: source.id, head_sha: source.head_sha,
    status: 'completed', conclusion: 'success', steps }] });
  const ciJobs = (source, steps) => {
    const jobs = ['project-technologies', 'verify', 'publish-image', 'docs-workflow-integrity'].map(name => ({ name, run_id: source.id, head_sha: source.head_sha,
      status: 'completed', conclusion: name === 'docs-workflow-integrity' ? 'skipped' : 'success', steps: name === 'publish-image' ? steps : [] }));
    return { total_count: 4, jobs };
  };
  const github = async path => {
    calls.push(path); let value;
    if (path.endsWith('/branches/master')) value = { commit: { sha: head } };
    else if (path.includes('/deploy-mstefan.yml/runs')) value = { workflow_runs: history };
    else if (path.includes('/ci.yml/runs')) value = { workflow_runs: [oldCi] };
    else if (/\/runs\/\d+$/.test(path)) value = { 10: legacy, 11: oldCi, 12: modern, 13: noop, 20: ci, 21: modernCi }[path.split('/').at(-1)];
    else if (path.includes('/runs/10/jobs')) value = deployJob(legacy, [step('Deploy exact CI event through restricted host entrypoint')]);
    else if (path.includes('/runs/12/jobs')) value = deployJob(modern, [step('Deploy exact CI event through restricted host entrypoint'), step(`Verified runtime ${runtime}`)]);
    else if (path.includes('/runs/13/jobs')) value = deployJob(noop, [step('Select runtime deployment inputs'), step('Deploy exact CI event through restricted host entrypoint', 'skipped'), step(`Runtime unchanged against ${before} deployment 10`)]);
    else if (path.includes('/runs/11/jobs')) value = ciJobs(oldCi, [step('Build and publish the deploy image for this commit')]);
    else if (path.includes('/runs/21/jobs')) value = ciJobs(modernCi, [step('Build and publish the deploy image for this commit')]);
    else if (path.includes('/runs/20/jobs')) value = ciJobs(ci, [step('Select runtime image inputs'),
      step(`Runtime inputs ${changed ? 'changed' : 'unchanged'} from ${before} to ${head} push ${pushBefore} deployment 10 recovery ${recovery}`),
      ...['Log in to the organization container registry', 'Build and publish the deploy image for this commit'].map(name => step(name, changed ? 'success' : 'skipped'))]);
    else throw Error(`Unexpected GitHub call ${path}`);
    assert(value, path);
    return mutate(structuredClone(value), path, calls.length);
  };
  return { github, calls };
}

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'runtime-inputs-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git(['init', '-q']); git(['config', 'user.name', 'Fixture']); git(['config', 'user.email', 'fixture@example.invalid']); git(['config', 'commit.gpgsign', 'false']);
  const write = (file, data) => { mkdirSync(join(root, file, '..'), { recursive: true }); writeFileSync(join(root, file), data); };
  const commit = () => { git(['add', '.']); git(['commit', '-qm', 'fixture']); return git(['rev-parse', 'HEAD']).trim(); };
  write('.dockerignore', readFileSync(new URL('../../.dockerignore', import.meta.url), 'utf8'));
  for (const file of ['Dockerfile.build', 'package.json', 'pnpm-lock.yaml', 'app/page.tsx']) write(file, 'original');
  write('.github/workflows/ci.yml', 'jobs:\n  verify: {}\n      - name: Build and publish the deploy image for this commit\n        run: docker build .\n');
  return { write, commit, git };
}

test('actual Git inputs ignore excluded tooling but include modes, shared files and the build command', t => {
  const f = fixture(t); let before = f.commit();
  for (const file of ['README.md', 'docs/test.md', '.github/scripts/new-test.mjs', '.github/workflows/deploy-mstefan.yml']) {
    f.write(file, 'tooling'); const after = f.commit();
    assert.equal(sameRuntimeInputs(before, after, f.git), true, file); before = after;
  }
  f.write('.github/workflows/ci.yml', "jobs:\n  verify: {tests: true}\n      - name: Build and publish the deploy image for this commit\n        if: steps.inputs.outputs.changed == 'true'\n        run: docker build .\n");
  let after = f.commit(); assert.equal(sameRuntimeInputs(before, after, f.git), true); before = after;
  for (const file of ['app/page.tsx', 'package.json', 'pnpm-lock.yaml', 'Dockerfile.build', '.gitattributes', '.github/actions/build/action.yml']) {
    f.write(file, 'changed'); after = f.commit(); assert.equal(sameRuntimeInputs(before, after, f.git), false, file); before = after;
  }
  f.write('.github/workflows/ci.yml', '      - name: Build and publish the deploy image for this commit\n        run: changed-build\n');
  after = f.commit(); assert.equal(sameRuntimeInputs(before, after, f.git), false); before = after;
  f.git(['update-index', '--chmod=+x', 'app/page.tsx']); f.git(['commit', '-qm', 'mode']); after = f.git(['rev-parse', 'HEAD']).trim();
  assert.equal(sameRuntimeInputs(before, after, f.git), false);
});

test('uninspectable Docker input policy fails rather than declaring a match', t => {
  const f = fixture(t); const before = f.commit();
  f.write('Dockerfile.build.dockerignore', '*'); let after = f.commit();
  assert.throws(() => sameRuntimeInputs(before, after, f.git), /Dockerfile-specific/);
  f.write('.dockerignore', '!docs'); after = f.commit();
  assert.throws(() => sameRuntimeInputs(before, after, f.git), /Unsupported/);
  assert.throws(() => sameRuntimeInputs(after, before, f.git));
});

test('overlapping runtime A then docs B publishes the complete B tree against deployed O', async t => {
  const f = fixture(t), original = f.commit();
  f.write('app/page.tsx', 'runtime A'); const a = f.commit();
  f.write('README.md', 'docs B'); const b = f.commit();
  const github = evidence({ history: [{ ...legacy, head_sha: original }], mutate: (value, path) => {
    if (path.endsWith('/branches/master')) value.commit.sha = b;
    if (path.includes('/ci.yml/runs')) value.workflow_runs = [{ ...oldCi, head_sha: original }];
    if (path.includes('/runs/11')) { if (value.jobs) for (const j of value.jobs) j.head_sha = original; else value.head_sha = original; }
    if (path.includes('/runs/10/jobs')) value.jobs[0].head_sha = original;
    return value;
  } }).github;
  const compare = (from, to) => sameRuntimeInputs(from, to, f.git);
  await assert.rejects(pushDecision(original, a, github, compare, { bootstrap: original }), /no longer current/);
  const selected = await pushDecision(a, b, github, compare, { bootstrap: original });
  assert.equal(selected.changed, true);
  assert.equal(selected.before, original);
  assert.equal(selected.pushBefore, a);
});

test('a successful superseded host event cannot replace the last verified runtime baseline', async () => {
  const f = evidence({ history: [modern, legacy], mutate: (value, path) => {
    if (path.includes('/runs/12/jobs')) value.jobs[0].steps.pop();
    return value;
  } });
  const selected = await pushDecision(runtime, head, f.github, (from, to) => from === runtime && to === head, options);
  assert.equal(selected.changed, true);
  assert.equal(selected.before, before);
});

test('a revert to O cannot skip a superseded or in-flight deployment of A', async () => {
  for (const status of ['completed', 'in_progress']) {
    const { github } = evidence({ history: [{ ...modern, status }, legacy], changed: true, pushBefore: runtime,
      recovery: 'uncertain', mutate(value, path) {
        if (path.includes('/runs/12/jobs')) value.jobs[0].steps.pop();
        return value;
      } });
    const compare = (from, to) => from === before && to === head;
    const plan = await pushDecision(runtime, head, github, compare, options);
    assert.equal(plan.changed, true);
    assert.equal(plan.recovery, 'uncertain');
    assert.equal((await deploymentDecision(ci, github, compare, options)).changed, true);
  }
});

test('completed runtime A covers docs B and no-op history retains the original beyond 30 runs', async () => {
  const selected = await pushDecision(runtime, head, evidence({ history: [modern, legacy] }).github,
    (from, to) => from === runtime && to === head, options);
  assert.equal(selected.changed, false);
  assert.equal(selected.baselineRun, modern.id);
  const f = evidence({ history: Array.from({ length: 30 }, () => noop) });
  const retained = await pushDecision(before, head, f.github, () => true, options);
  assert.equal(retained.changed, false);
  assert.equal(retained.baselineRun, legacy.id);
  assert(f.calls.some(path => path.endsWith('/actions/runs/10')));
});

test('superseded selection before SSH leaves runtime work pending for a docs push', async () => {
  const { github } = evidence({ history: [{ ...modern, conclusion: 'failure' }, legacy], mutate(value, path) {
    if (path.includes('/runs/12/jobs')) {
      value.jobs[0].conclusion = 'failure';
      value.jobs[0].steps = [step('Select runtime deployment inputs', 'failure'),
        step('Deploy exact CI event through restricted host entrypoint', 'skipped')];
    }
    return value;
  } });
  const plan = await pushDecision(runtime, head, github, (from, to) => from === runtime && to === head, options);
  assert.equal(plan.changed, true);
  assert.equal(plan.recovery, false);
});

test('queue cancellations preserve pending work while incomplete or started deployments stay guarded', async () => {
  for (const steps of [[], null, [step('Deploy exact CI event through restricted host entrypoint', 'cancelled')]]) {
    const { github } = evidence({ history: [{ ...modern, conclusion: 'cancelled' }, legacy], mutate(value, path) {
      if (path.includes('/runs/12/jobs')) Object.assign(value.jobs[0], { conclusion: 'cancelled', steps });
      return value;
    } });
    const decision = pushDecision(runtime, head, github, (from, to) => from === runtime && to === head, options);
    if (steps?.length === 0) assert.equal((await decision).changed, true);
    else await assert.rejects(decision, /failed deployment/);
  }
});

test('failed release refuses docs-only retries while a real runtime fix follows the original gates', async () => {
  const failed = { ...modern, conclusion: 'failure' };
  await assert.rejects(pushDecision(runtime, head, evidence({ history: [failed, legacy] }).github,
    (from, to) => from === runtime && to === head, options), /failed deployment/);
  const repaired = await pushDecision(runtime, head, evidence({ history: [failed, legacy] }).github, () => false, options);
  assert.equal(repaired.changed, true);
  assert.equal(repaired.recovery, true);
});

test('unknown or forged baseline evidence fails safely before credentials', async () => {
  await assert.rejects(deployedBaseline(head, evidence({ history: [] }).github, { ...options, compare: () => true }), /No verified/);
  await assert.rejects(deployedBaseline(head, evidence().github, { bootstrap: fix, compare: () => true }), /No verified/);
  for (const mutate of [
    (value, path) => { if (path.includes('/runs/10/jobs')) value.jobs[0].conclusion = 'failure'; return value; },
    (value, path) => { if (path.endsWith('/runs/11')) value.head_repository.id = 1; return value; },
    (value, path) => { if (path.includes('/runs/11/jobs')) value.jobs.find(j => j.name === 'publish-image').steps[0].conclusion = 'skipped'; return value; },
    (value, path) => { if (path.includes('/runs/13/jobs')) value.jobs[0].steps.at(-1).name = `Runtime unchanged against ${fix} deployment 10`; return value; },
  ]) await assert.rejects(pushDecision(before, head, evidence({ history: [noop], mutate }).github, () => true, options));
});

test('downstream checks exact publication evidence and the latest runtime before private access', async () => {
  const changed = evidence({ changed: true, pushBefore: runtime });
  const selected = await deploymentDecision(ci, changed.github, (from, to) => from === runtime && to === head, options);
  assert.equal(selected.changed, true);
  assert(changed.calls.includes('/repos/mstefan-dev/mstefan-dev/actions/runs/20'));
  const covered = await deploymentDecision(ci, evidence({ changed: true, pushBefore: runtime, history: [modern, legacy] }).github,
    (from, to) => from === runtime && to === head, options);
  assert.equal(covered.changed, false);
  assert.equal(covered.baselineRun, modern.id);
  await assert.rejects(deploymentDecision(ci, evidence({ changed: false, history: [modern, legacy], pushBefore: runtime }).github,
    (from, to) => from === before && to === head, options), /missing candidate image/);
});

test('legacy/unbound and mismatched CI records cannot authorize private access', async () => {
  for (const mutate of [
    (value, path) => path.endsWith('/runs/20') ? { ...value, head_sha: before } : value,
    (value, path) => { if (path.includes('/runs/20/jobs')) value.total_count = 101; return value; },
    (value, path) => { if (path.includes('/runs/20/jobs')) value.jobs.find(j => j.name === 'publish-image').steps = []; return value; },
    (value, path) => { if (path.includes('/runs/20/jobs')) value.jobs.find(j => j.name === 'publish-image').steps.at(-1).conclusion = 'success'; return value; },
  ]) await assert.rejects(deploymentDecision(ci, evidence({ mutate }).github, () => true, options));
  await assert.rejects(deploymentDecision({ ...ci, event: 'pull_request' }, evidence().github, () => true, options), /Untrusted/);
});

test('GitHub confirmation records a runtime only when the successful source remains master', async () => {
  const { confirmRuntime } = await import('./runtime-inputs.mjs');
  assert.equal(await confirmRuntime(ci, evidence().github), true);
  assert.equal(await confirmRuntime(ci, evidence({ mutate: (value, path) => path.endsWith('/branches/master') ? { commit: { sha: runtime } } : value }).github), false);
  await assert.rejects(confirmRuntime(ci, evidence({ mutate: (value, path) => path.endsWith('/runs/20') ? { ...value, head_sha: before } : value }).github));
});
