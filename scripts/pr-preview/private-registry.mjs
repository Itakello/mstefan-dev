import { pathToFileURL } from 'node:url';
import { githubReader, hasPrivatePreview, trustedRun } from './private-artifact.mjs';

const repo = 'Itakello/mstefan-dev';
const prefix = `/repos/${repo}`;
const publisher = '.github/workflows/publish-private-preview-image.yml';
const trustedFiles = [publisher, 'scripts/pr-preview/publish-private-image.py', 'scripts/pr-preview/preview_image.py', 'scripts/pr-preview/private-artifact.mjs', 'scripts/pr-preview/controller.mjs'];
const digest = /^sha256:[0-9a-f]{64}$/;
const sha = /^[0-9a-f]{40}$/;

export async function resolveRegistryReceipt(number, gh) {
  if (!Number.isSafeInteger(number) || number < 1) throw new Error('Invalid PR number');
  const prPath = `${prefix}/pulls/${number}`;
  const pr = await gh(prPath);
  if (!hasPrivatePreview(pr, number)) return { state: 'withdraw' };
  if (!sha.test(pr.head.sha) || !sha.test(pr.base.sha)) throw new Error('Invalid PR revision');
  const buildWorkflow = `${prefix}/contents/.github/workflows/private-preview-image.yml`;
  const [base, head, sources, publishers] = await Promise.all([
    gh(`${buildWorkflow}?ref=${pr.base.sha}`), gh(`${buildWorkflow}?ref=${pr.head.sha}`),
    gh(`${prefix}/actions/workflows/private-preview-image.yml/runs?event=pull_request&status=success&head_sha=${pr.head.sha}&per_page=10`),
    gh(`${prefix}/actions/workflows/publish-private-preview-image.yml/runs?event=workflow_run&status=success&branch=master&per_page=20`),
  ]);
  if (base.type !== 'file' || head.type !== 'file' || !sha.test(base.sha) || base.sha !== head.sha) return { state: 'withdraw' };
  if (!Array.isArray(sources.workflow_runs) || sources.workflow_runs.length > 10 || !Array.isArray(publishers.workflow_runs) || publishers.workflow_runs.length > 20) throw new Error('Unbounded preview run history');
  const runs = sources.workflow_runs.filter(run => trustedRun(pr, run) && run.pull_requests?.length === 1 && run.pull_requests[0].number === number);
  const candidates = [];
  for (const run of publishers.workflow_runs) {
    if (run.event !== 'workflow_run' || run.status !== 'completed' || run.conclusion !== 'success'
      || run.path !== publisher || run.head_branch !== 'master' || !sha.test(run.head_sha)
      || run.repository?.full_name !== repo || run.head_repository?.full_name !== repo
      || !Number.isSafeInteger(run.id) || run.id < 1) continue;
    const artifacts = await gh(`${prefix}/actions/runs/${run.id}/artifacts?per_page=10`);
    if (!Array.isArray(artifacts.artifacts) || artifacts.total_count !== artifacts.artifacts.length || artifacts.total_count > 10) throw new Error('Unbounded publisher artifacts');
    const activeArtifacts = artifacts.artifacts.filter(item => item.expired !== true);
    if (!activeArtifacts.some(item => runs.some(source => item.name === `private-preview-registry-receipt-${source.id}`))) continue;
    const definitions = await Promise.all(trustedFiles.map(async file => {
      const [current, historical] = await Promise.all([gh(`${prefix}/contents/${file}?ref=${pr.base.sha}`), gh(`${prefix}/contents/${file}?ref=${run.head_sha}`)]);
      return current.type === 'file' && historical.type === 'file' && sha.test(current.sha) && current.sha === historical.sha;
    }));
    if (!definitions.every(Boolean)) continue;
    for (const source of runs) {
      for (const artifact of activeArtifacts.filter(item => item.name === `private-preview-registry-receipt-${source.id}`)) {
        if (artifact.expired !== false || !Number.isSafeInteger(artifact.id) || artifact.id < 1 || !digest.test(artifact.digest)
          || !Number.isSafeInteger(artifact.size_in_bytes) || artifact.size_in_bytes < 1 || artifact.size_in_bytes > 65536) throw new Error('Invalid registry receipt artifact');
        candidates.push({ state: 'ready', head: pr.head.sha, pr: number, runId: source.id,
          receipt: { id: artifact.id, digest: artifact.digest, size: artifact.size_in_bytes }, publisherRunId: run.id });
      }
    }
  }
  if (candidates.length > 1) throw new Error('Ambiguous registry publication');
  const current = await gh(prPath);
  if (!hasPrivatePreview(current, number)) return { state: 'withdraw' };
  if (current.head.sha !== pr.head.sha || current.base.sha !== pr.base.sha) return { state: 'pending', head: current.head.sha };
  return candidates[0] ?? { state: 'pending', head: pr.head.sha };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(JSON.stringify(await resolveRegistryReceipt(Number(process.argv[2]), githubReader(process.env.GITHUB_TOKEN)))); }
  catch { console.error('Registry receipt resolution failed'); process.exitCode = 1; }
}
