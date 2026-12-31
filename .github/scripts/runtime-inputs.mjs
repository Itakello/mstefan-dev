import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const repository = 'mstefan-dev/mstefan-dev';
const repositoryId = 1036248352;
const prefix = `/repos/${repository}`;
const revision = /^[a-f0-9]{40}$/;
const excluded = ['.github', '.codex', '.agents', 'docs', 'README.md', 'AGENTS.md', 'DESIGN.md',
  'scripts/visual-review/ai-review.mjs', 'tests/ai-visual-review.test.mjs',
  'scripts/pr-preview/publish-private-image.py', 'scripts/pr-preview/test_publish_private_image.py'];
const git = args => execFileSync('git', args, { encoding: 'utf8' });
const conditional = "        if: steps.inputs.outputs.changed == 'true'\n";

function finalStep(workflow, name) {
  const marker = `      - name: ${name}\n`;
  assert(workflow.split(marker).length === 2, 'Missing or ambiguous release recipe');
  return workflow.slice(workflow.indexOf(marker)).replace(conditional, '');
}

function identity(sha, run) {
  assert(revision.test(sha), 'Invalid source revision');
  const policy = run(['show', `${sha}:.dockerignore`]);
  const rules = new Set(policy.split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('#')));
  assert(![...rules].some(rule => rule.startsWith('!')) && excluded.every(path => rules.has(path) || rules.has(`/${path}`)),
    'Unsupported Docker input exclusions');
  const entries = run(['ls-tree', '-r', '-z', '--full-tree', sha]).split('\0').filter(Boolean).filter(line => {
    const path = line.split('\t')[1];
    assert(path, 'Invalid source entry');
    return path.startsWith('.github/actions/') || !excluded.some(root => path === root || path.startsWith(`${root}/`));
  });
  assert(!run(['ls-tree', '--name-only', sha, '--', 'Dockerfile.build.dockerignore']).trim(), 'Dockerfile-specific exclusions require review');
  for (const path of ['.dockerignore', 'Dockerfile.build', 'package.json', 'pnpm-lock.yaml']) {
    assert(entries.some(line => line.startsWith('100644 blob ') && line.endsWith(`\t${path}`)), 'Missing regular build input');
  }
  const workflow = run(['show', `${sha}:.github/workflows/ci.yml`]);
  return JSON.stringify([policy, entries, finalStep(workflow, 'Build and publish the deploy image for this commit')]);
}

export function sameRuntimeInputs(before, after, run = git) {
  assert(revision.test(before) && revision.test(after), 'Exact source revisions required');
  run(['merge-base', '--is-ancestor', before, after]);
  return identity(before, run) === identity(after, run);
}

function trustedRun(run, workflow, event) {
  return run?.path === `.github/workflows/${workflow}` && run.event === event && run.head_branch === 'master'
    && revision.test(run.head_sha) && run.status === 'completed' && run.conclusion === 'success'
    && Number.isSafeInteger(run.id) && run.id > 0
    && [run.repository, run.head_repository].every(repo => repo?.id === repositoryId && repo.full_name === repository);
}

async function currentMaster(head, github) {
  assert((await github(`${prefix}/branches/master`)).commit?.sha === head, 'Candidate is no longer current master');
}

async function runJobs(run, github) {
  const response = await github(`${prefix}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`);
  assert(Array.isArray(response?.jobs) && response.jobs.length === response.total_count && response.total_count <= 100,
    'Incomplete workflow jobs');
  assert(response.jobs.every(job => job.run_id === run.id && job.head_sha === run.head_sha && job.status === 'completed'), 'Mismatched workflow jobs');
  return response.jobs;
}

function oneStep(steps, name, conclusion) {
  const matches = steps.filter(step => step.name === name);
  return matches.length === 1 && matches[0].conclusion === conclusion;
}

async function ciEvidence(id, head, github) {
  const run = await github(`${prefix}/actions/runs/${id}`);
  assert(trustedRun(run, 'ci.yml', 'push') && run.id === id && run.head_sha === head, 'Triggering CI run changed');
  const skippedName = "github.event.action == 'edited' && !github.event.changes.base && 'docs-workflow-integrity (text edit)' || 'docs-workflow-integrity'";
  const jobs = (await runJobs(run, github)).map(job => ({ ...job, name: job.name === skippedName ? 'docs-workflow-integrity' : job.name }));
  const required = ['project-technologies', 'verify', 'publish-image'];
  assert(jobs.length === 4 && [...required, 'docs-workflow-integrity'].every(name => jobs.filter(job => job.name === name).length === 1)
    && required.every(name => jobs.find(job => job.name === name).conclusion === 'success')
    && jobs.find(job => job.name === 'docs-workflow-integrity').conclusion === 'skipped', 'CI checks incomplete or mismatched');
  const steps = jobs.find(job => job.name === 'publish-image').steps;
  assert(Array.isArray(steps), 'Missing publication steps');
  return steps;
}

function bootstrapSha() {
  const { sha } = JSON.parse(readFileSync(new URL('./runtime-bootstrap.json', import.meta.url), 'utf8'));
  assert(revision.test(sha), 'Invalid transition runtime baseline');
  return sha;
}

async function actualBaseline(run, github, { compare, bootstrap }) {
  assert(trustedRun(run, 'deploy-mstefan.yml', 'workflow_run'), 'Untrusted runtime baseline');
  const jobs = await runJobs(run, github);
  assert(jobs.length === 1 && jobs[0].name === 'deploy' && jobs[0].conclusion === 'success', 'Unverified deployment job');
  const steps = jobs[0].steps ?? [];
  if (run.head_sha === bootstrap && run.display_title === 'Deploy mstefan.dev'
    && oneStep(steps, 'Deploy exact CI event through restricted host entrypoint', 'success')) {
    const ci = await github(`${prefix}/actions/workflows/ci.yml/runs?head_sha=${bootstrap}&branch=master&event=push&status=success&per_page=10`);
    assert(Array.isArray(ci.workflow_runs) && ci.workflow_runs.length <= 10, 'Incomplete transition CI history');
    for (const source of ci.workflow_runs) {
      if (!trustedRun(source, 'ci.yml', 'push') || source.head_sha !== bootstrap) continue;
      const published = await ciEvidence(source.id, bootstrap, github);
      if (oneStep(published, 'Build and publish the deploy image for this commit', 'success')) return { sha: bootstrap, runId: run.id };
    }
    throw new Error('Transition runtime has no verified publication');
  }
  const source = /^deploy-([a-f0-9]{40})-ci-([1-9][0-9]*)$/.exec(run.display_title);
  assert(source, 'Runtime baseline lacks a triggering CI identity');
  const published = await ciEvidence(Number(source[2]), source[1], github);
  assert(oneStep(steps, 'Deploy exact CI event through restricted host entrypoint', 'success')
    && oneStep(steps, `Verified runtime ${source[1]}`, 'success')
    && oneStep(published, 'Build and publish the deploy image for this commit', 'success'), 'Runtime result is not verified');
  return { sha: source[1], runId: run.id };
}

export async function deployedBaseline(head, github, { compare = sameRuntimeInputs, bootstrap = bootstrapSha(), currentRunId = null } = {}) {
  assert(revision.test(head), 'Invalid candidate revision');
  const response = await github(`${prefix}/actions/workflows/deploy-mstefan.yml/runs?branch=master&event=workflow_run&per_page=30`);
  assert(Array.isArray(response.workflow_runs) && response.workflow_runs.length <= 30, 'Incomplete deployment history');
  let failed = false;
  let uncertain = false;
  for (const run of response.workflow_runs) {
    if (run.id === currentRunId) continue;
    if (run.status !== 'completed') {
      uncertain = true;
      continue;
    }
    if (run.conclusion === 'skipped') continue;
    if (run.conclusion !== 'success') {
      const jobs = await runJobs(run, github);
      const cancelledInQueue = run.conclusion === 'cancelled' && (jobs.length === 0 ||
        (jobs.length === 1 && jobs[0].name === 'deploy' && jobs[0].conclusion === 'cancelled'
          && Array.isArray(jobs[0].steps) && jobs[0].steps.length === 0));
      const untouched = jobs.length === 1 && jobs[0].name === 'deploy'
        && oneStep(jobs[0].steps ?? [], 'Deploy exact CI event through restricted host entrypoint', 'skipped');
      if (!cancelledInQueue && !untouched) failed = true;
      continue;
    }
    if (!trustedRun(run, 'deploy-mstefan.yml', 'workflow_run')) continue;
    const jobs = await runJobs(run, github);
    if (jobs.length !== 1 || jobs[0].name !== 'deploy' || jobs[0].conclusion !== 'success') continue;
    const steps = jobs[0].steps ?? [];
    if (oneStep(steps, 'Deploy exact CI event through restricted host entrypoint', 'success')
      && (oneStep(steps, `Verified runtime ${/^deploy-([a-f0-9]{40})-ci-/.exec(run.display_title)?.[1]}`, 'success') || run.head_sha === bootstrap && run.display_title === 'Deploy mstefan.dev')) {
      const baseline = await actualBaseline(run, github, { compare, bootstrap });
      compare(baseline.sha, head);
      return { ...baseline, failed, uncertain };
    }
    if (oneStep(steps, 'Deploy exact CI event through restricted host entrypoint', 'success')) {
      uncertain = true;
      continue;
    }
    const hints = steps.filter(step => step.conclusion === 'success')
      .map(step => /^Runtime unchanged against ([a-f0-9]{40}) deployment ([1-9][0-9]*)$/.exec(step.name)).filter(Boolean);
    if (hints.length) {
      assert(hints.length === 1 && oneStep(steps, 'Select runtime deployment inputs', 'success'), 'Ambiguous retained runtime evidence');
      const original = await github(`${prefix}/actions/runs/${hints[0][2]}`);
      const baseline = await actualBaseline(original, github, { compare, bootstrap });
      assert(baseline.sha === hints[0][1], 'Retained runtime identity mismatch');
      compare(baseline.sha, head);
      return { ...baseline, failed, uncertain };
    }
  }
  throw new Error('No verified deployed runtime is available');
}

export async function pushDecision(pushBefore, head, github, compare = sameRuntimeInputs, options = {}) {
  assert(revision.test(pushBefore) && revision.test(head), 'Exact push revisions required');
  await currentMaster(head, github);
  const pushChanged = !compare(pushBefore, head);
  const baseline = await deployedBaseline(head, github, { ...options, compare });
  assert(!baseline.failed || pushChanged, 'A failed deployment requires a new runtime change or attended recovery');
  const changed = baseline.failed || baseline.uncertain || !compare(baseline.sha, head);
  await currentMaster(head, github);
  return { changed, before: baseline.sha, head, pushBefore, baselineRun: baseline.runId, recovery: baseline.failed || (baseline.uncertain ? 'uncertain' : false) };
}

export async function deploymentDecision(eventRun, github, compare = sameRuntimeInputs, options = {}) {
  assert(trustedRun(eventRun, 'ci.yml', 'push'), 'Untrusted triggering CI event');
  await currentMaster(eventRun.head_sha, github);
  const steps = await ciEvidence(eventRun.id, eventRun.head_sha, github);
  assert(oneStep(steps, 'Select runtime image inputs', 'success'), 'Missing trusted input selection');
  const markers = steps.filter(step => step.conclusion === 'success')
    .map(step => /^Runtime inputs (changed|unchanged) from ([a-f0-9]{40}) to ([a-f0-9]{40}) push ([a-f0-9]{40}) deployment ([1-9][0-9]*) recovery (true|false|uncertain)$/.exec(step.name)).filter(Boolean);
  assert(markers.length === 1 && markers[0][3] === eventRun.head_sha, 'Missing exact publication input evidence');
  const [, decision, before, head, pushBefore, baselineRun, recovery] = markers[0];
  const original = await github(`${prefix}/actions/runs/${baselineRun}`);
  const baseline = await actualBaseline(original, github, { compare, bootstrap: options.bootstrap ?? bootstrapSha() });
  assert(baseline.sha === before, 'Publication runtime baseline changed');
  const pushChanged = !compare(pushBefore, head);
  assert(recovery !== 'true' || pushChanged, 'Recovery cannot retry documentation-only changes');
  const published = decision === 'changed';
  assert(published === (recovery !== 'false' || !compare(before, head)), 'CI input decision does not match source');
  for (const name of ['Log in to the organization container registry', 'Build and publish the deploy image for this commit']) {
    assert(oneStep(steps, name, published ? 'success' : 'skipped'), 'CI publication outcome mismatch');
  }
  const result = await pushDecision(pushBefore, head, github, compare, options);
  assert(!result.changed || published, 'Runtime baseline advanced; rerun CI to publish the missing candidate image');
  return result;
}

export async function confirmRuntime(eventRun, github) {
  assert(trustedRun(eventRun, 'ci.yml', 'push'), 'Untrusted triggering CI event');
  const current = await github(`${prefix}/actions/runs/${eventRun.id}`);
  assert(trustedRun(current, 'ci.yml', 'push') && current.id === eventRun.id && current.head_sha === eventRun.head_sha, 'Triggering CI run changed');
  return (await github(`${prefix}/branches/master`)).commit?.sha === eventRun.head_sha;
}

export function githubReader(token) {
  assert(token, 'GitHub token is required');
  let count = 0;
  const deadline = Date.now() + 90_000;
  return async path => {
    assert(++count <= 100 && Date.now() < deadline, 'GitHub selection budget exceeded');
    const result = await fetch(`https://api.github.com${path}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
      redirect: 'error', signal: AbortSignal.timeout(15_000) });
    assert(result.ok, 'GitHub evidence unavailable');
    return result.json();
  };
}

export async function main(env = process.env) {
  assert(env.GITHUB_REPOSITORY === repository && env.GITHUB_REF === 'refs/heads/master', 'Untrusted release context');
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  const github = githubReader(env.GITHUB_TOKEN);
  const options = { currentRunId: Number(env.GITHUB_RUN_ID) };
  let result;
  if (env.GITHUB_EVENT_NAME === 'push') {
    assert(event.repository?.id === repositoryId && event.after === env.GITHUB_SHA && !event.deleted, 'Untrusted push event');
    result = await pushDecision(event.before, event.after, github, sameRuntimeInputs, options);
  } else {
    assert(env.GITHUB_EVENT_NAME === 'workflow_run', 'Untrusted deployment event');
    result = await deploymentDecision(event.workflow_run, github, sameRuntimeInputs, options);
  }
  appendFileSync(env.GITHUB_OUTPUT, `changed=${result.changed}\ndecision=${result.changed ? 'changed' : 'unchanged'}\nbefore=${result.before}\nhead=${result.head}\npush_before=${result.pushBefore}\nbaseline_run=${result.baselineRun}\nrecovery=${result.recovery}\n`);
  console.log(result.changed ? 'Runtime inputs differ from the verified release; existing deployment checks remain required.' : 'Verified runtime inputs already cover this push; private access is unnecessary.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  (async () => {
    if (process.argv[2] === '--confirm-runtime') {
      assert(process.env.GITHUB_REPOSITORY === repository && process.env.GITHUB_REF === 'refs/heads/master'
        && process.env.GITHUB_EVENT_NAME === 'workflow_run', 'Untrusted confirmation context');
      const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
      const verified = await confirmRuntime(event.workflow_run, githubReader(process.env.GITHUB_TOKEN));
      appendFileSync(process.env.GITHUB_OUTPUT, `verified=${verified}\n`);
    } else await main();
  })().catch(error => { console.error(`Release input selection stopped: ${error.message}`); process.exitCode = 1; });
}
