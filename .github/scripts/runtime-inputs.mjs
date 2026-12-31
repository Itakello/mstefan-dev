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

function trustedCi(run) {
  return run?.path === '.github/workflows/ci.yml' && run.event === 'push' && run.head_branch === 'master'
    && revision.test(run.head_sha) && run.status === 'completed' && run.conclusion === 'success'
    && Number.isSafeInteger(run.id) && run.id > 0
    && [run.repository, run.head_repository].every(repo => repo?.id === repositoryId && repo.full_name === repository);
}

async function currentMaster(head, github) {
  assert((await github(`${prefix}/branches/master`)).commit?.sha === head, 'Candidate is no longer current master');
}

export async function pushDecision(before, head, github, compare = sameRuntimeInputs) {
  assert(revision.test(before) && revision.test(head), 'Exact push revisions required');
  await currentMaster(head, github);
  const changed = !compare(before, head);
  await currentMaster(head, github);
  return { changed, before, head };
}

export async function deploymentDecision(eventRun, github, compare = sameRuntimeInputs) {
  assert(trustedCi(eventRun), 'Untrusted triggering CI event');
  const run = await github(`${prefix}/actions/runs/${eventRun.id}`);
  assert(trustedCi(run) && run.id === eventRun.id && run.head_sha === eventRun.head_sha, 'Triggering CI run changed');
  const response = await github(`${prefix}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`);
  assert(Array.isArray(response?.jobs) && response.jobs.length === response.total_count && response.total_count <= 100,
    'Incomplete CI jobs');
  const skippedName = "github.event.action == 'edited' && !github.event.changes.base && 'docs-workflow-integrity (text edit)' || 'docs-workflow-integrity'";
  const jobs = response.jobs.map(job => ({ ...job, name: job.name === skippedName ? 'docs-workflow-integrity' : job.name }));
  const required = ['project-technologies', 'verify', 'publish-image'];
  assert(jobs.length === 4 && jobs.every(job => job.run_id === run.id && job.head_sha === run.head_sha && job.status === 'completed')
    && [...required, 'docs-workflow-integrity'].every(name => jobs.filter(job => job.name === name).length === 1)
    && required.every(name => jobs.find(job => job.name === name).conclusion === 'success')
    && jobs.find(job => job.name === 'docs-workflow-integrity').conclusion === 'skipped', 'CI checks incomplete or mismatched');
  const steps = jobs.find(job => job.name === 'publish-image').steps;
  assert(Array.isArray(steps) && steps.filter(step => step.name === 'Select runtime image inputs' && step.conclusion === 'success').length === 1,
    'Missing trusted input selection');
  const markers = steps.filter(step => step.conclusion === 'success')
    .map(step => /^Runtime inputs (changed|unchanged) from ([a-f0-9]{40}) to ([a-f0-9]{40})$/.exec(step.name)).filter(Boolean);
  assert(markers.length === 1 && markers[0][3] === run.head_sha, 'Missing exact push input evidence');
  const result = await pushDecision(markers[0][2], run.head_sha, github, compare);
  assert(result.changed === (markers[0][1] === 'changed'), 'CI input decision does not match source');
  for (const name of ['Log in to the organization container registry', 'Build and publish the deploy image for this commit']) {
    const found = steps.filter(step => step.name === name);
    assert(found.length === 1 && found[0].conclusion === (result.changed ? 'success' : 'skipped'), 'CI publication outcome mismatch');
  }
  return result;
}

export function githubReader(token) {
  assert(token, 'GitHub token is required');
  let count = 0;
  const deadline = Date.now() + 90_000;
  return async path => {
    assert(++count <= 10 && Date.now() < deadline, 'GitHub selection budget exceeded');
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
  let result;
  if (env.GITHUB_EVENT_NAME === 'push') {
    assert(event.repository?.id === repositoryId && event.after === env.GITHUB_SHA && !event.deleted, 'Untrusted push event');
    result = await pushDecision(event.before, event.after, github);
  } else {
    assert(env.GITHUB_EVENT_NAME === 'workflow_run', 'Untrusted deployment event');
    result = await deploymentDecision(event.workflow_run, github);
  }
  appendFileSync(env.GITHUB_OUTPUT, `changed=${result.changed}\ndecision=${result.changed ? 'changed' : 'unchanged'}\nbefore=${result.before}\nhead=${result.head}\n`);
  console.log(result.changed ? 'Runtime inputs changed; existing release checks remain required.' : 'This push has no runtime input changes; release state is not queried.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(`Release input selection stopped: ${error.message}`); process.exitCode = 1; });
}
