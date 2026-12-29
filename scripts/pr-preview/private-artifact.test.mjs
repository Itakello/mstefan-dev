import assert from 'node:assert/strict';
import test from 'node:test';
import { hasPrivatePreview, resolvePrivateArtifact, trustedPrivateArtifact, trustedRun } from './private-artifact.mjs';

const repo = { full_name: 'mstefan-dev/mstefan-dev', id: 1036248352 };
const head = 'a'.repeat(40);
const blob = 'b'.repeat(40);
const pr = {
  number: 173, state: 'open', labels: [{ name: 'preview' }],
  base: { ref: 'master', repo, sha: 'e'.repeat(40) },
  head: { ref: 'feat/check-preview', repo, sha: head },
};
const run = {
  id: 100, event: 'pull_request', status: 'completed', conclusion: 'success',
  path: '.github/workflows/private-preview-image.yml',
  repository: repo, head_repository: repo, head_sha: head, head_branch: pr.head.ref,
};
const artifact = {
  name: `private-preview-image-${head}`, id: 101, digest: `sha256:${'c'.repeat(64)}`,
  expired: false, size_in_bytes: 551042013,
};
const workflow = { base: blob, head: blob };

test('only an open internal PR from this repository targeting master asks for a preview', () => {
  assert.equal(hasPrivatePreview(pr, 173), true);
  assert.equal(hasPrivatePreview({ ...pr, labels: [] }, 173), true);
  assert.equal(hasPrivatePreview({ ...pr, state: 'closed' }, 173), false);
  assert.equal(hasPrivatePreview({ ...pr, base: { ...pr.base, ref: 'other' } }, 173), false);
  assert.equal(hasPrivatePreview({ ...pr, head: { ...pr.head, repo: { full_name: 'other/mstefan-dev' } } }, 173), false);
});

test('accepts the sole live digest-bound artifact for the current head', () => {
  assert.deepEqual(trustedPrivateArtifact(pr, 173, run, [artifact], workflow), {
    id: artifact.id, digest: artifact.digest, head, size: artifact.size_in_bytes,
  });
});

test('rejects stale, failed, forged-workflow and ambiguous artifacts', () => {
  for (const override of [
    { head_sha: 'd'.repeat(40) }, { head_branch: 'other' }, { conclusion: 'failure' },
    { path: '.github/workflows/other.yml' }, { event: 'pull_request_target' },
  ]) assert.equal(trustedPrivateArtifact(pr, 173, { ...run, ...override }, [artifact], workflow), null);
  assert.equal(trustedPrivateArtifact(pr, 173, run, [artifact], { ...workflow, head }), null);
  assert.equal(trustedPrivateArtifact(pr, 173, run, [artifact, { ...artifact, id: 102 }], workflow), null);
  for (const override of [{ expired: true }, { digest: '' }, { size_in_bytes: 2 ** 32 }]) {
    assert.equal(trustedPrivateArtifact(pr, 173, run, [{ ...artifact, ...override }], workflow), null);
  }
});

function reader(next, changedWorkflow = false) {
  let reads = 0;
  const calls = [];
  const gh = async path => {
    calls.push(path);
    if (path.endsWith('/pulls/173')) return reads++ === 0 ? pr : next;
    if (path.includes('/contents/')) {
      return { type: 'file', sha: changedWorkflow && path.endsWith(head) ? head : blob };
    }
    if (/\/actions\/runs\/\d+$/.test(path)) return run;
    if (path.includes('/workflows/')) return { workflow_runs: [run] };
    if (path.endsWith('/actions/runs/100/artifacts?per_page=10')) {
      return { total_count: 1, artifacts: [artifact] };
    }
    throw new Error('Unexpected provider call');
  };
  return { gh, calls };
}

test('rereads PR state, exact head and base before allowing a deployment', async () => {
  const accepted = reader(pr);
  assert.equal((await resolvePrivateArtifact(173, accepted.gh)).state, 'ready');
  assert.equal(accepted.calls.at(-1), '/repos/mstefan-dev/mstefan-dev/pulls/173');

  const removed = reader({ ...pr, state: 'closed' });
  assert.deepEqual(await resolvePrivateArtifact(173, removed.gh), { state: 'withdraw' });

  const headChanged = 'f'.repeat(40);
  const changed = reader({ ...pr, head: { ...pr.head, sha: headChanged } });
  assert.deepEqual(await resolvePrivateArtifact(173, changed.gh), { state: 'pending', head: headChanged });
});

test('a PR that changes the build workflow never supplies a deployment artifact', async () => {
  const changed = reader(pr, true);
  assert.deepEqual(await resolvePrivateArtifact(173, changed.gh), { state: 'pending', head });
  assert.ok(!changed.calls.some(call => call.includes('/artifacts')));
});


test('publisher resolves only its exact triggering build run', async () => {
  const accepted = reader(pr);
  const result = await resolvePrivateArtifact(173, accepted.gh, 100);
  assert.ok(accepted.calls.some(path => path.endsWith('/actions/runs/100')));
  assert.ok(!accepted.calls.some(path => path.includes('/workflows/private-preview-image.yml/runs')));
  assert.equal(result.runId, 100);
  assert.equal(result.pr, 173);
  const other = reader(pr);
  assert.deepEqual(await resolvePrivateArtifact(173, other.gh, 99), { state: 'pending', head });
  assert.ok(!other.calls.some(call => call.includes('/artifacts')));
});

test('repository transfer rejects a new repository at the approved name and the old owner', () => {
  for (const wrong of [{ full_name: repo.full_name, id: 1 }, { full_name: 'Itakello/mstefan-dev', id: repo.id }]) {
    assert.equal(trustedRun(pr, { ...run, repository: wrong }), false);
    assert.equal(trustedRun(pr, { ...run, head_repository: wrong }), false);
  }
});

test('protected dispatch binds the PR head without trusting its workflow file', () => {
  const dispatched = { ...run, event: 'workflow_dispatch', head_branch: 'master', head_sha: pr.base.sha,
    display_title: `private-preview-pr-173-${head}` };
  assert.ok(trustedPrivateArtifact({ ...pr, labels: [] }, 173, dispatched, [artifact], workflow));
  assert.equal(trustedPrivateArtifact(pr, 173, { ...dispatched, display_title: `private-preview-pr-174-${head}` }, [artifact], workflow), null);
  assert.equal(trustedPrivateArtifact(pr, 173, { ...dispatched, display_title: `private-preview-pr-173-${'f'.repeat(40)}` }, [artifact], workflow), null);
});
