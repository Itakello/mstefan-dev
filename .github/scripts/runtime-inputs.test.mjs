import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deploymentDecision, pushDecision, sameRuntimeInputs } from './runtime-inputs.mjs';

const head = 'a'.repeat(40), before = 'b'.repeat(40);
const repo = { id: 1036248352, full_name: 'mstefan-dev/mstefan-dev' };
const ci = { id: 20, path: '.github/workflows/ci.yml', event: 'push', head_branch: 'master', head_sha: head,
  status: 'completed', conclusion: 'success', repository: repo, head_repository: repo };
const step = (name, conclusion = 'success') => ({ name, conclusion });

function evidence(changed = false, mutate = value => value) {
  const calls = [];
  const github = async path => {
    calls.push(path); let value;
    if (path.endsWith('/branches/master')) value = { commit: { sha: head } };
    else if (path.endsWith('/runs/20')) value = ci;
    else if (path.includes('/runs/20/jobs')) {
      const steps = [step('Select runtime image inputs'), step(`Runtime inputs ${changed ? 'changed' : 'unchanged'} from ${before} to ${head}`),
        ...['Log in to the organization container registry', 'Build and publish the deploy image for this commit'].map(name => step(name, changed ? 'success' : 'skipped'))];
      const jobs = ['project-technologies', 'verify', 'publish-image', 'docs-workflow-integrity'].map(name => ({ name, run_id: ci.id, head_sha: head, status: 'completed',
        conclusion: name === 'docs-workflow-integrity' ? 'skipped' : 'success', steps: name === 'publish-image' ? steps : [] }));
      value = { total_count: jobs.length, jobs };
    } else throw Error(`Unexpected GitHub call ${path}`);
    return mutate(structuredClone(value), path, calls.length);
  };
  return { github, calls };
}

test('immutable push inputs alone select changed or unchanged work without interpreting release health', async () => {
  for (const changed of [false, true]) {
    const f = evidence(changed);
    assert.deepEqual(await pushDecision(before, head, f.github, () => !changed), { changed, before, head });
    assert.equal(f.calls.length, 2);
    assert(f.calls.every(path => path.endsWith('/branches/master')));
  }
  await assert.rejects(pushDecision('0'.repeat(40), head, evidence().github, () => { throw Error('not ancestor'); }));
});

test('downstream decision binds to the exact successful triggering CI and recomputes its source comparison', async () => {
  for (const changed of [false, true]) {
    const f = evidence(changed);
    assert.deepEqual(await deploymentDecision(ci, f.github, (from, to) => { assert.equal(from, before); assert.equal(to, head); return !changed; }),
      { changed, before, head });
    assert.equal(f.calls[0], '/repos/mstefan-dev/mstefan-dev/actions/runs/20');
    assert.equal(f.calls.length, 4);
    assert(!f.calls.some(path => path.includes('/workflows/')));
  }
});

test('no history scan or latest-successful assumption can strand fixes or infer a failed runtime is current', async () => {
  // This fresh changed CI is accepted independently of any prior failed/cancelled/no-op workflows.
  const changed = evidence(true);
  assert.equal((await deploymentDecision(ci, changed.github, () => false)).changed, true);
  const unchanged = evidence(false);
  assert.equal((await deploymentDecision(ci, unchanged.github, () => true)).changed, false);
  assert(changed.calls.concat(unchanged.calls).every(path => !path.includes('/workflows/')));
});

test('missing, forged, ambiguous, failed or mismatched CI evidence stops private access', async () => {
  const changes = [
    (value, path) => path.endsWith('/runs/20') ? { ...value, id: 21 } : value,
    (value, path) => path.endsWith('/runs/20') ? { ...value, head_sha: before } : value,
    (value, path) => path.endsWith('/runs/20') ? { ...value, repository: { ...repo, id: 1 } } : value,
    (value, path) => path.includes('/jobs') ? { ...value, total_count: 101 } : value,
    (value, path) => path.includes('/jobs') ? { ...value, jobs: value.jobs.map(j => ({ ...j, conclusion: 'failure' })) } : value,
    (value, path) => { if (path.includes('/jobs')) value.jobs.find(j => j.name === 'publish-image').steps = []; return value; },
    (value, path) => { if (path.includes('/jobs')) value.jobs.find(j => j.name === 'publish-image').steps.push(step(`Runtime inputs unchanged from ${before} to ${head}`)); return value; },
    (value, path) => { if (path.includes('/jobs')) value.jobs.find(j => j.name === 'publish-image').steps.at(-1).conclusion = 'success'; return value; },
    (value, path, count) => path.endsWith('/branches/master') && count > 3 ? { commit: { sha: before } } : value,
    () => { throw Error('Unavailable'); },
  ];
  for (const change of changes) await assert.rejects(deploymentDecision(ci, evidence(false, change).github, () => true));
  await assert.rejects(deploymentDecision(ci, evidence(true).github, () => true), /does not match source/);
  for (const event of [{ ...ci, event: 'pull_request' }, { ...ci, head_repository: { ...repo, id: 1 } }, { ...ci, conclusion: 'failure' }]) {
    await assert.rejects(deploymentDecision(event, evidence().github, () => true), /Untrusted/);
  }
});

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
