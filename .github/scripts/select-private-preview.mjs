import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { githubReader, hasPrivatePreview, resolvePrivateArtifact } from '../../scripts/pr-preview/private-artifact.mjs';
import { resolveRegistryReceipt } from '../../scripts/pr-preview/private-registry.mjs';

const prefix = '/repos/mstefan-dev/mstefan-dev';

export async function selectPrivatePreview(number, head, github, { artifact = resolvePrivateArtifact, receipt = resolveRegistryReceipt, now = Date.now } = {}) {
  assert(Number.isSafeInteger(number) && number > 0 && /^[a-f0-9]{40}$/.test(head), 'Invalid preview request');
  const path = `${prefix}/pulls/${number}`;
  const initial = await github(path);
  assert(hasPrivatePreview(initial, number) && initial.head.sha === head, 'Preview request is no longer current');
  let build = true;
  let reads = 0;
  const deadline = now() + 60_000;
  const bounded = async (...args) => {
    assert(++reads <= 40 && now() < deadline, 'Preview reuse lookup budget exceeded');
    return github(...args);
  };
  try {
    const publication = await receipt(number, bounded);
    if (publication.state === 'ready' && publication.head === head && publication.pr === number) {
      const archive = await artifact(number, bounded, publication.runId);
      build = !(archive.state === 'ready' && archive.head === head && archive.pr === number && archive.runId === publication.runId);
    }
  } catch {
    // Missing, expired or unverifiable publication evidence requires a fresh isolated build.
  }
  const current = await github(path);
  assert(hasPrivatePreview(current, number) && current.head.sha === head && current.base.sha === initial.base.sha,
    'Preview changed during reuse selection');
  return { build };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  (async () => {
    assert(process.env.GITHUB_REPOSITORY === 'mstefan-dev/mstefan-dev' && process.env.GITHUB_REF === 'refs/heads/master'
      && process.env.GITHUB_EVENT_NAME === 'workflow_dispatch', 'Untrusted preview selection');
    const result = await selectPrivatePreview(Number(process.env.NUMBER), process.env.COMMIT, githubReader(process.env.GITHUB_TOKEN));
    appendFileSync(process.env.GITHUB_OUTPUT, `build=${result.build}\n`);
    console.log(result.build ? 'Build a fresh preview with the existing isolated workflow.' : 'Reuse the verified archive and registry receipt for this exact PR head.');
  })().catch(error => { console.error(`Preview selection stopped: ${error.message}`); process.exitCode = 1; });
}
