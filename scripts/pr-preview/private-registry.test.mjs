import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveRegistryReceipt } from './private-registry.mjs';

const repo = { full_name: 'mstefan-dev/mstefan-dev', id: 1036248352 };
const head = 'a'.repeat(40);
const base = 'b'.repeat(40);
const pr = { number: 173, state: 'open', labels: [{ name: 'preview' }], base: { ref: 'master', repo, sha: base }, head: { ref: 'topic', repo, sha: head } };
const source = { id: 12, event: 'pull_request', status: 'completed', conclusion: 'success', path: '.github/workflows/private-preview-image.yml', repository: repo, head_repository: repo, head_sha: head, head_branch: 'topic', pull_requests: [{ number: 173 }] };
const publisher = { id: 30, event: 'workflow_dispatch', status: 'completed', conclusion: 'success', path: '.github/workflows/publish-private-preview-image.yml', repository: repo, head_repository: repo, head_branch: 'master', head_sha: base };
const receipt = { id: 50, name: 'private-preview-registry-receipt-12', workflow_run: { id: 30 }, expired: false, size_in_bytes: 500, digest: 'sha256:' + 'c'.repeat(64) };

function reader({ current = pr, publication = publisher, artifact = receipt, artifacts = null, build = source, differentCode = false, total = null } = {}) {
  let reads = 0;
  return async path => {
    if (path.endsWith('/pulls/173')) return reads++ ? current : pr;
    if (path.includes('/contents/')) return { type: 'file', sha: differentCode && path.includes('publish-private-image.py') ? path.endsWith(base) ? base : head : base };
    if (path.includes('/private-preview-image.yml/runs')) return { workflow_runs: [build] };
    if (path.endsWith('/actions/artifacts?name=private-preview-registry-receipt-12&per_page=10')) return { total_count: total ?? (artifacts ?? [artifact]).length, artifacts: artifacts ?? [artifact] };
    if (path.endsWith('/actions/runs/30')) return publication;
    throw new Error('Unexpected API read ' + path);
  };
}

test('registry lookup binds publisher receipt to its exact same-repository build and PR', async () => {
  const result = await resolveRegistryReceipt(173, reader());
  assert.equal(result.state, 'ready');
  assert.equal(result.runId, 12);
  assert.equal(result.publisherRunId, 30);
  assert.equal(result.receipt.id, 50);
});

test('registry lookup fails closed on duplicate or malformed receipts', async () => {
  await assert.rejects(resolveRegistryReceipt(173, reader({ artifacts: [receipt, { ...receipt, id: 51 }] })), /Ambiguous/);
  await assert.rejects(resolveRegistryReceipt(173, reader({ total: 11 })), /Unbounded/);
  await assert.rejects(resolveRegistryReceipt(173, reader({ artifact: { ...receipt, workflow_run: null } })), /Invalid/);
  await assert.rejects(resolveRegistryReceipt(173, reader({ artifact: { ...receipt, size_in_bytes: 2 ** 20 } })), /Invalid/);
});

test('untrusted source, publisher and receipt cannot select an image', async () => {
  for (const changes of [{ id: 31 }, { event: 'push' }, { event: 'workflow_run' }, { head_repository: { full_name: 'other/repo' } }, { head_branch: 'topic' }]) {
    assert.equal((await resolveRegistryReceipt(173, reader({ publication: { ...publisher, ...changes } }))).state, 'pending');
  }
  assert.equal((await resolveRegistryReceipt(173, reader({ build: { ...source, pull_requests: [{ number: 174 }] } }))).state, 'pending');
  assert.equal((await resolveRegistryReceipt(173, reader({ artifact: { ...receipt, name: 'private-preview-registry-receipt-99' } }))).state, 'pending');
});

test('closed or moved PR never receives the resolved registry receipt', async () => {
  assert.deepEqual(await resolveRegistryReceipt(173, reader({ current: { ...pr, state: 'closed' } })), { state: 'withdraw' });
  assert.deepEqual(await resolveRegistryReceipt(173, reader({ current: { ...pr, head: { ...pr.head, sha: 'd'.repeat(40) } } })), { state: 'pending', head: 'd'.repeat(40) });
});


test('publisher definitions must match the current trusted base', async () => {
  const result = await resolveRegistryReceipt(173, reader({ publication: { ...publisher, head_sha: 'd'.repeat(40) }, differentCode: true }));
  assert.equal(result.state, 'pending');
});


test('expired matching receipts become pending and do not obscure a live exact receipt', async () => {
  const expired = { ...receipt, expired: true, id: 49 };
  assert.deepEqual(await resolveRegistryReceipt(173, reader({ artifact: expired })), { state: 'pending', head });
  const result = await resolveRegistryReceipt(173, reader({ artifacts: [expired, receipt] }));
  assert.equal(result.state, 'ready');
  assert.equal(result.receipt.id, receipt.id);
  await assert.rejects(resolveRegistryReceipt(173, reader({ artifact: { ...receipt, expired: null } })), /Invalid/);
});


test('protected dispatched builds serve older PR branches without matching workflow files', async () => {
  const build = { ...source, event: 'workflow_dispatch', head_branch: 'master', head_sha: base,
    display_title: `private-preview-pr-173-${head}`, pull_requests: [] };
  assert.equal((await resolveRegistryReceipt(173, reader({ build }))).state, 'ready');
  assert.equal((await resolveRegistryReceipt(173, reader({ build: { ...build, head_branch: 'topic' } }))).state, 'pending');
});

test('unrelated newer runs cannot hide an older valid receipt', async () => {
  const gh = reader();
  const result = await resolveRegistryReceipt(173, path => {
    if (path.endsWith('per_page=100&page=1')) {
      return { workflow_runs: Array.from({ length: 100 }, () => ({ ...source, head_sha: base })) };
    }
    return gh(path);
  });
  assert.equal(result.state, 'ready');
});
