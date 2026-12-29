import { pathToFileURL } from 'node:url';
import { validatePR, trustedRepository } from './controller.mjs';

const repo = 'mstefan-dev/mstefan-dev';
const workflow = '.github/workflows/private-preview-image.yml';
const sha256 = /^sha256:[0-9a-f]{64}$/;
const maxArtifactBytes = 750 * 1024 * 1024;

export function hasPrivatePreview(pr, number) {
  return validatePR(pr, number) && pr.state === 'open' && pr.base.ref === 'master';
}

export function trustedRun(pr, run) {
  return (run?.event === 'workflow_dispatch' && run.head_branch === 'master'
      && /^[0-9a-f]{40}$/.test(run.head_sha) && run.display_title === `private-preview-pr-${pr.number}-${pr.head.sha}`
      || run?.event === 'pull_request' && run.head_sha === pr.head.sha && run.head_branch === pr.head.ref) && run.status === 'completed' && run.conclusion === 'success'
    && run.path === workflow && trustedRepository(run.repository)
    && trustedRepository(run.head_repository)
    && Number.isSafeInteger(run.id) && run.id > 0;
}

export function trustedPrivateArtifact(pr, number, run, artifacts, workflowFiles) {
  if (!hasPrivatePreview(pr, number) || !trustedRun(pr, run)) return null;
  const head = pr.head.sha;

  // A PR build must use the same workflow definition as the protected base.
  if (!/^[0-9a-f]{40}$/.test(workflowFiles?.base) || workflowFiles.head !== workflowFiles.base) return null;

  const name = `private-preview-image-${head}`;
  const matches = Array.isArray(artifacts) ? artifacts.filter(artifact => artifact?.name === name) : [];
  if (matches.length !== 1) return null;
  const artifact = matches[0];
  if (artifact.expired !== false || !sha256.test(artifact.digest)
    || !Number.isSafeInteger(artifact.id) || artifact.id < 1
    || !Number.isSafeInteger(artifact.size_in_bytes) || artifact.size_in_bytes < 1
    || artifact.size_in_bytes > maxArtifactBytes) return null;
  return { id: artifact.id, digest: artifact.digest, head, size: artifact.size_in_bytes };
}

export async function* matchingBuilds(pr, gh, expectedRun = null) {
  const actions = `/repos/${repo}/actions`;
  if (expectedRun !== null) {
    const run = await gh(`${actions}/runs/${expectedRun}`);
    if (run?.id === expectedRun && trustedRun(pr, run)) yield run;
    return;
  }
  // GitHub lists newest first. Neither the artifact nor its receipt survives eight days.
  const cutoff = Date.now() - 8 * 86400000;
  for (let page = 1; ; page++) {
    const { workflow_runs: runs } = await gh(`${actions}/workflows/private-preview-image.yml/runs?per_page=100&page=${page}`);
    if (!Array.isArray(runs) || runs.length > 100) throw new Error('Invalid build history');
    for (const run of runs) if (trustedRun(pr, run)) yield run;
    if (runs.length < 100 || Date.parse(runs.at(-1).created_at) < cutoff) return;
  }
}

export async function resolvePrivateArtifact(number, gh, expectedRun = null) {
  if (!Number.isSafeInteger(number) || number < 1) throw new Error('Invalid PR number');
  const prefix = `/repos/${repo}`;
  const prPath = `${prefix}/pulls/${number}`;
  const pr = await gh(prPath);
  if (!hasPrivatePreview(pr, number)) return { state: 'withdraw' };
  const { sha: head } = pr.head;
  const base = pr.base.sha;
  if (!/^[0-9a-f]{40}$/.test(base)) throw new Error('Invalid PR base revision');

  const files = `${prefix}/contents/${workflow}`;
  const baseWorkflow = await gh(`${files}?ref=${base}`, { missing: true });
  if (baseWorkflow?.type !== 'file') return { state: 'withdraw' };
  for await (const run of matchingBuilds(pr, gh, expectedRun)) {
    const historical = await gh(`${files}?ref=${run.head_sha}`, { missing: true });
    if (historical?.type !== 'file' || historical.sha !== baseWorkflow.sha) continue;
    const result = await gh(`${prefix}/actions/runs/${run.id}/artifacts?per_page=10`);
    if (!Number.isSafeInteger(result?.total_count) || result.total_count > 10
      || result.total_count !== result.artifacts?.length) continue;
    const artifact = trustedPrivateArtifact(pr, number, run, result.artifacts, { base: baseWorkflow.sha, head: historical.sha });
    if (!artifact) continue;
    const current = await gh(prPath);
    if (!hasPrivatePreview(current, number)) return { state: 'withdraw' };
    if (current.head.sha !== head || current.base.sha !== base) return { state: 'pending', head: current.head.sha };
    return { state: 'ready', ...artifact, ...(expectedRun === null ? {} : { runId: run.id, pr: number }) };
  }
  return { state: 'pending', head };
}

export function githubReader(token) {
  if (!token) throw new Error('GITHUB_TOKEN is required');
  return async (path, { missing = false } = {}) => {
    const response = await fetch(`https://api.github.com${path}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
      redirect: 'error', signal: AbortSignal.timeout(15_000),
    });
    if (missing && response.status === 404) return null;
    if (!response.ok) throw new Error(`GitHub read failed (${response.status})`);
    return response.json();
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const number = Number(process.argv[2]);
    console.log(JSON.stringify(await resolvePrivateArtifact(number, githubReader(process.env.GITHUB_TOKEN), process.argv[3] ? Number(process.argv[3]) : null)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
