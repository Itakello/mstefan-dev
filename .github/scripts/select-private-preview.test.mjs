import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { selectPrivatePreview } from './select-private-preview.mjs';

const head = 'a'.repeat(40), base = 'b'.repeat(40), blob = 'c'.repeat(40);
const repo = { id: 1036248352, full_name: 'mstefan-dev/mstefan-dev' };
const pr = { number: 173, state: 'open', labels: [], base: { ref: 'master', sha: base, repo }, head: { ref: 'topic', sha: head, repo } };
const source = { id: 10, path: '.github/workflows/private-preview-image.yml', event: 'workflow_dispatch', status: 'completed', conclusion: 'success',
  head_sha: 'd'.repeat(40), head_branch: 'master', display_title: `private-preview-pr-173-${head}`, repository: repo, head_repository: repo };
const published = { ...source, id: 20, path: '.github/workflows/publish-private-preview-image.yml' };
const archive = { id: 101, name: `private-preview-image-${head}`, digest: `sha256:${'d'.repeat(64)}`, expired: false, size_in_bytes: 500 };
const receipt = { id: 102, name: 'private-preview-registry-receipt-10', digest: `sha256:${'e'.repeat(64)}`, expired: false, size_in_bytes: 100,
  workflow_run: { id: 20 } };

function evidence(change = value => value) {
  const calls = [];
  const github = async path => {
    calls.push(path); let value;
    if (path.endsWith('/pulls/173')) value = pr;
    else if (path.includes('/contents/')) value = { type: 'file', sha: blob };
    else if (path.includes('/private-preview-image.yml/runs')) value = { workflow_runs: [source] };
    else if (path.endsWith('/runs/10/artifacts?per_page=10')) value = { total_count: 1, artifacts: [archive] };
    else if (path.includes('/actions/artifacts?name=')) value = { total_count: 1, artifacts: [receipt] };
    else if (path.endsWith('/actions/runs/20')) value = published;
    else if (path.endsWith('/actions/runs/10')) value = source;
    else throw Error(`Unexpected GitHub read ${path}`);
    return change(structuredClone(value), path, calls.length);
  };
  return { github, calls };
}

test('reuses only a current exact-head archive and compatible registry receipt', async () => {
  const f = evidence();
  assert.deepEqual(await selectPrivatePreview(173, head, f.github), { build: false });
  assert.equal(f.calls.at(-1), '/repos/mstefan-dev/mstefan-dev/pulls/173');
  assert(f.calls.length < 40);
});

test('missing, expired, forged or incompatible evidence falls back to an isolated build', async () => {
  const mutations = [
    (value, path) => { if (path.includes('/private-preview-image.yml/runs')) value.workflow_runs[0].conclusion = 'failure'; return value; },
    (value, path) => { if (path.endsWith('/runs/10/artifacts?per_page=10')) value.artifacts[0].expired = true; return value; },
    (value, path) => { if (path.includes('/actions/artifacts?name=')) value.artifacts[0].expired = true; return value; },
    (value, path) => { if (path.endsWith('/actions/runs/20')) value.repository.id = 1; return value; },
    (value, path) => { if (path.includes('/contents/') && path.endsWith(source.head_sha)) value.sha = path.includes('private-preview-image.yml') ? 'f'.repeat(40) : blob; return value; },
    (value, path) => { if (path.includes('/actions/artifacts?name=')) value.artifacts[0].digest = ''; return value; },
    (value, path) => { if (path.includes('/private-preview-image.yml/runs')) throw Error('GitHub unavailable'); return value; },
  ];
  for (const mutation of mutations) {
    const f = evidence(mutation);
    assert.deepEqual(await selectPrivatePreview(173, head, f.github), { build: true });
  }
});

test('changed or closed PRs stop rather than rebuilding a stale request', async () => {
  for (const invalid of [{ ...pr, state: 'closed' }, { ...pr, head: { ...pr.head, sha: base } }, { ...pr, base: { ...pr.base, sha: head } }]) {
    let count = 0;
    const f = evidence((value, path) => path.endsWith('/pulls/173') && count++ > 0 ? invalid : value);
    await assert.rejects(selectPrivatePreview(173, head, f.github));
  }
  await assert.rejects(selectPrivatePreview(173, 'bad', evidence().github));
  await assert.rejects(selectPrivatePreview(173, head, async () => ({ ...pr, head: { ...pr.head, repo: { ...repo, id: 1 } } })));
});

test('bounded lookup failure rebuilds only after rereading the current PR', async () => {
  const f = evidence();
  const artifact = async (_, github) => { for (let i = 0; i < 50; i++) await github('/repos/mstefan-dev/mstefan-dev/pulls/173'); };
  assert.deepEqual(await selectPrivatePreview(173, head, f.github, { artifact }), { build: true });
  assert.equal(f.calls.length, 42);
});

test('release credentials and private access remain conditional while all review checks run', () => {
  const ci = readFileSync(new URL('../workflows/ci.yml', import.meta.url), 'utf8');
  assert.match(ci, /Verify release input and preview reuse decisions\n        run: node --test \.github\/scripts\/\*\.test\.mjs/);
  for (const name of ['Log in to the organization container registry', 'Build and publish the deploy image for this commit']) {
    assert(ci.includes(`- name: ${name}\n        if: steps.inputs.outputs.changed == 'true'`));
  }
  const deploy = readFileSync(new URL('../workflows/deploy-mstefan.yml', import.meta.url), 'utf8');
  assert(deploy.indexOf('Select runtime deployment inputs') < deploy.indexOf('Join the tailnet'));
  for (const name of ['Join the tailnet for the deploy trigger', 'Deploy exact CI event through restricted host entrypoint']) {
    assert(deploy.includes(`- name: ${name}\n        if: steps.inputs.outputs.changed == 'true'`));
  }
  const preview = readFileSync(new URL('../workflows/private-preview-image.yml', import.meta.url), 'utf8');
  assert.match(preview, /build:\n    if: needs.select.outputs.build == 'true'/);
  assert.match(preview, /ref: \$\{\{ inputs.head \}\}/);
  assert.match(preview, /publish:\n    needs: build/);
});
