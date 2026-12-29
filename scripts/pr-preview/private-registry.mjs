import { trustedRepository } from './controller.mjs';
import { pathToFileURL } from 'node:url';
import { githubReader, hasPrivatePreview, matchingBuilds } from './private-artifact.mjs';

const repo = 'mstefan-dev/mstefan-dev';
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
  const base = await gh(`${buildWorkflow}?ref=${pr.base.sha}`);
  if (base.type !== 'file' || !sha.test(base.sha)) return { state: 'withdraw' };
  const candidates = [];
  for await (const source of matchingBuilds(pr, gh)) {
    if (source.event === 'pull_request' && (source.pull_requests?.length !== 1 || source.pull_requests[0].number !== number)) continue;
    const historical = await gh(`${buildWorkflow}?ref=${source.head_sha}`);
    if (historical?.type !== 'file' || historical.sha !== base.sha) continue;
    const name = `private-preview-registry-receipt-${source.id}`;
    const result = await gh(`${prefix}/actions/artifacts?name=${name}&per_page=10`);
    if (!Array.isArray(result.artifacts) || result.total_count !== result.artifacts.length || result.total_count > 10) throw new Error('Unbounded publisher artifacts');
    for (const artifact of result.artifacts) {
      if (artifact.name !== name || artifact.expired === true) continue;
      const runId = artifact.workflow_run?.id;
      if (!Number.isSafeInteger(runId) || runId < 1) throw new Error('Invalid registry receipt publisher');
      const run = await gh(`${prefix}/actions/runs/${runId}`);
      if (run.id !== runId || run.event !== 'workflow_dispatch' || run.status !== 'completed' || run.conclusion !== 'success'
        || run.path !== publisher || run.head_branch !== 'master' || !sha.test(run.head_sha)
        || !trustedRepository(run.repository) || !trustedRepository(run.head_repository)) continue;
      const definitions = await Promise.all(trustedFiles.map(async file => {
        const [current, historical] = await Promise.all([gh(`${prefix}/contents/${file}?ref=${pr.base.sha}`), gh(`${prefix}/contents/${file}?ref=${run.head_sha}`)]);
        return current.type === 'file' && historical.type === 'file' && sha.test(current.sha) && current.sha === historical.sha;
      }));
      if (!definitions.every(Boolean)) continue;
      if (artifact.expired !== false || !Number.isSafeInteger(artifact.id) || artifact.id < 1 || !digest.test(artifact.digest)
        || !Number.isSafeInteger(artifact.size_in_bytes) || artifact.size_in_bytes < 1 || artifact.size_in_bytes > 65536) throw new Error('Invalid registry receipt artifact');
      candidates.push({ state: 'ready', head: pr.head.sha, pr: number, runId: source.id,
        receipt: { id: artifact.id, digest: artifact.digest, size: artifact.size_in_bytes }, publisherRunId: run.id });
    }
    if (candidates.length) break;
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
