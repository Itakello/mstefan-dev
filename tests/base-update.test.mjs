import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {main as aiReview} from '../scripts/visual-review/ai-review.mjs';
import {main as chromatic} from '../scripts/visual-review/chromatic.mjs';
import {equivalentUpdate, priorVisualStatuses, reusableParent, visualReuse} from '../scripts/visual-review/base-update.mjs';

const sha = digit => digit.repeat(40);
const tree = files => ({truncated:false, tree:Object.entries(files).map(([path, value]) => ({
  type:'blob', path, mode:'100644', sha:sha(value),
}))});
const update = path => {
  const oldBase = {'components/Journey.tsx':'a', [path]:'1'};
  const oldHead = {...oldBase, 'components/Journey.tsx':'b'};
  const base = {...oldBase, [path]:'2'};
  const head = {...base, 'components/Journey.tsx':'b'};
  return [oldBase, oldHead, base, head].map(tree);
};

test('unrelated documentation and deployment Python updates preserve the authored changes', () => {
  for (const path of ['README.md', 'docs/presentation-previews.md', 'deploy/event/controller.py', 'deploy/event/test_controller.py']) {
    assert.equal(equivalentUpdate(...update(path)), true, path);
  }
});

test('shared dependencies, contracts, automation and unknown paths require full checks', () => {
  for (const path of ['components/Other.tsx', 'package.json', 'pnpm-lock.yaml', '.github/workflows/ci.yml',
    'AGENTS.md', 'DESIGN.md', 'docs/automation/ai-visual-review.md', 'docs/nested/page.md',
    'deploy/event/controller.sh', 'deploy/other/controller.py', 'unknown.data']) {
    assert.equal(equivalentUpdate(...update(path)), false, path);
  }
  const trees = update('README.md');
  for (const index of [2, 3]) trees[index].tree.push({path:'package.json', type:'blob', mode:'100644', sha:sha('c')});
  assert.equal(equivalentUpdate(...trees), false, 'mixed safe and shared changes');
});

test('overlap and merge resolutions cannot reuse evidence', () => {
  const overlap = update('README.md');
  overlap[1].tree.find(entry => entry.path === 'README.md').sha = sha('3');
  assert.equal(equivalentUpdate(...overlap), false, 'base changes a PR path');
  const resolution = update('README.md');
  resolution[3].tree.find(entry => entry.path === 'components/Journey.tsx').sha = sha('c');
  assert.equal(equivalentUpdate(...resolution), false, 'merge changes the reviewed code');
  const extra = update('README.md');
  extra[3].tree.push({path:'components/New.tsx', type:'blob', mode:'100644', sha:sha('d')});
  assert.equal(equivalentUpdate(...extra), false, 'merge introduces another file');
});

test('changed file modes and symlinks require full checks', () => {
  for (const mode of ['100755', '120000']) {
    const trees = update('README.md');
    for (const index of [2, 3]) trees[index].tree.find(entry => entry.path === 'README.md').mode = mode;
    assert.equal(equivalentUpdate(...trees), false, mode);
  }
});

test('incomplete tree evidence cannot prove equivalence', () => {
  for (const index of [0, 1, 2, 3]) {
    const trees = update('README.md');
    trees[index].truncated = true;
    assert.equal(equivalentUpdate(...trees), false, `truncated tree ${index}`);
  }
});

const base = sha('a');
const status = (context, description) => ({context, state:'success', creator:{id:41898282}, description:`PR275 ${base}: ${description}`});
const approvals = () => [status('AI visual review', 'complete review: 172 captures'), status('Chromatic', '104 visual tests passed')];

test('both visual approvals must identify the PR, base and trusted creator', () => {
  assert.equal(priorVisualStatuses(approvals(), 275, base), true);
  assert.equal(priorVisualStatuses(approvals(), 276, base), false);
  assert.equal(priorVisualStatuses(approvals(), 275, sha('b')), false);
  for (const index of [0, 1]) {
    const statuses = approvals();
    statuses[index].creator.id = 123;
    assert.equal(priorVisualStatuses(statuses, 275, base), false, `untrusted creator ${index}`);
    assert.equal(priorVisualStatuses(approvals().filter((_, i) => i !== index), 275, base), false, `missing approval ${index}`);
  }
});

test('newer failed or pending visual results supersede successful history', () => {
  for (const state of ['failure', 'error', 'pending']) {
    for (const index of [0, 1]) {
      const statuses = approvals();
      statuses.unshift({...statuses[index], state});
      assert.equal(priorVisualStatuses(statuses, 275, base), false, `${state} ${index}`);
    }
  }
  assert.equal(priorVisualStatuses([...approvals(), ...Array.from({length:98}, () => status('Other', 'pass'))], 275, base), false, 'possibly truncated history');
});

test('missing AI verdicts cannot substitute for a completed review', () => {
  for (const description of ['Visual tests passed; AI unavailable (provider failed)', 'no UI-impacting paths changed', 'validating evidence']) {
    const statuses = approvals();
    statuses[0] = status('AI visual review', description);
    assert.equal(priorVisualStatuses(statuses, 275, base), false, description);
  }
});

test('previously reused visual approvals retain their immutable source identity', () => {
  const statuses = ['AI visual review', 'Chromatic'].map(context => status(context, `reused from ${sha('c')}`));
  assert.equal(priorVisualStatuses(statuses, 275, base), true);
  statuses[0].description = `PR275 ${base}: reused from missing`;
  assert.equal(priorVisualStatuses(statuses, 275, base), false);
});

test('related changes within the deployment controller require full verification', () => {
  for (const path of ['deploy/event/trigger.py', 'deploy/payload-production/staging_refresh.py']) {
    const trees = update('deploy/event/controller.py');
    for (const i of [1, 3]) trees[i].tree.push({path, type:'blob', mode:'100644', sha:sha('d')});
    assert.equal(equivalentUpdate(...trees), false);
  }
});

const repository = 'owner/site';
const repo = {full_name:repository};
const previous = sha('b');
const pr = {number:275, labels:[], base:{ref:'master', sha:sha('c'), repo}, head:{ref:'feature', sha:sha('d'), repo}};
const source = {id:18,run_attempt:1};

function fixture(visual = true) {
  const name = visual ? 'Visual review gate' : 'verify';
  const check = {name, app:{id:15368}, head_sha:previous, conclusion:'success', check_suite:{id:20},
    details_url:`https://github.com/${repository}/actions/runs/10/job/12`};
  const run = {event:'pull_request', head_repository:repo, head_branch:pr.head.ref, head_sha:previous, check_suite_id:20,
    path:`.github/workflows/${visual ? 'visual-review' : 'ci'}.yml`};
  const statuses = approvals();
  const parents = [{sha:previous},{sha:pr.base.sha}];
  const jobs = [
    {name:'Classify UI impact',steps:[{name:'Reuse verified visual inputs',conclusion:'success'}]},
    {name:'Playwright journey and screenshot consistency',conclusion:'skipped'},
  ];
  const blob = {sha:sha('b'),encoding:'base64',size:0,content:''};
  const responses = new Map([
    [`/git/blobs/${blob.sha}`,blob],
    [`/git/commits/${pr.head.sha}`,{parents}],
    [`/compare/${previous}...${pr.base.sha}?per_page=1`,{merge_base_commit:{sha:base}}],
    [`/commits/${previous}/check-runs?check_name=${encodeURIComponent(name)}&per_page=100`,{total_count:1,check_runs:[check]}],
    ['/actions/runs/10',run],
    [`/commits/${previous}/statuses?per_page=100`,statuses],
    ['/actions/runs/18/attempts/1/jobs?per_page=100',{jobs}],
  ]);
  const trees = update('README.md');
  [base,previous,pr.base.sha,pr.head.sha].forEach((id,i) => responses.set(`/git/trees/${id}?recursive=1`,trees[i]));
  const github = async path => {
    assert.ok(responses.has(path), path);
    return responses.get(path);
  };
  return {github,check,run,statuses,parents,jobs,trees,blob};
}

test('CI and visual gates require separate successful checks for a pure base merge', async () => {
  for (const visual of [false,true]) {
    const {github,check,run,parents} = fixture(visual);
    const decide = () => reusableParent(github,pr,repository,visual,previous);
    assert.equal(await decide(),previous);
    assert.equal(await reusableParent(github,pr,repository,visual,sha('f')),undefined);
    assert.equal(await reusableParent(github,{...pr,labels:[{name:'visual-review'}]},repository,visual),undefined);
    check.conclusion = 'failure';
    assert.equal(await decide(),undefined);
    check.conclusion = 'success';
    run.check_suite_id++;
    assert.equal(await decide(),undefined);
    run.check_suite_id--;
    run.path = '.github/workflows/other.yml';
    assert.equal(await decide(),undefined);
    parents.pop();
    assert.equal(await decide(),undefined);
  }
});

test('Docker exclusions and preview publishing changes reuse only visual evidence for independent PR sources', async () => {
  for (const path of ['.dockerignore', '.github/workflows/private-preview-image.yml', '.github/workflows/publish-private-preview-image.yml',
    'scripts/pr-preview/private-registry.mjs', 'scripts/pr-preview/private-registry.test.mjs',
    'scripts/pr-preview/publish-private-image.py', 'scripts/pr-preview/test_publish_private_image.py']) {
    for (const visual of [true,false]) {
      const f = fixture(visual);
      const replacement = update(path);
      f.trees.forEach((t,i) => Object.assign(t,replacement[i]));
      assert.equal(await reusableParent(f.github,pr,repository,visual),visual ? previous : undefined,path);
      if (!visual) continue;
      for (const dependency of ['readFileSync(".dockerignore")', 'import x from "../scripts/pr-preview/private-registry.mjs"']) {
        f.blob.content = Buffer.from(dependency).toString('base64');
        f.blob.size = Buffer.byteLength(dependency);
        assert.equal(await reusableParent(f.github,pr,repository,true),undefined,dependency);
      }
      f.blob.content = ''; f.blob.size = 0;
      for (const i of [1,3]) f.trees[i].tree.push({path:'Dockerfile',type:'blob',mode:'100644',sha:sha('f')});
      assert.equal(await reusableParent(f.github,pr,repository,true),undefined,'related PR Docker change');
    }
  }
});

test('trusted consumers repeat the proof and reject stale or inconsistent evidence', async () => {
  const {github,jobs,statuses,trees} = fixture();
  const consume = () => visualReuse(github,pr,repository,source);
  assert.equal(await consume(),previous);
  assert.equal(await visualReuse(github,pr,repository,{...source, run_attempt:2}),undefined);
  jobs[1].conclusion = 'success';
  await assert.rejects(consume,/Inconsistent/);
  jobs[1].conclusion = 'skipped';
  trees[3].truncated = true;
  await assert.rejects(consume,/evidence changed/);
  trees[3].truncated = false;
  statuses[0].state = 'pending';
  await assert.rejects(consume,/evidence changed/);
  jobs[0].steps[0].conclusion = 'skipped';
  assert.equal(await consume(),undefined);
});

test('both trusted consumers publish the new revision with its source, without a provider request', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'base-update-'));
  t.after(() => rmSync(directory, {recursive:true,force:true}));
  const env = {GITHUB_EVENT_NAME:'workflow_run', GITHUB_REPOSITORY:repository, GITHUB_RUN_ATTEMPT:'1',
    GITHUB_EVENT_PATH:join(directory,'event.json'), RUNNER_TEMP:directory, GITHUB_RUN_ID:'19'};
  writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({workflow_run:source}));
  const {github} = fixture();
  const writes = [];
  const fetcher = async (url, options) => {
    const prefix = `https://api.github.com/repos/${repository}`;
    assert.ok(url.startsWith(prefix));
    const path = url.slice(prefix.length);
    if (path === '/actions/runs/18') return Response.json({...source, repository:repo, head_sha:pr.head.sha,
      event:'pull_request', name:'Visual review', path:'.github/workflows/visual-review.yml',
      status:'completed', conclusion:'success', pull_requests:[pr]});
    if (path === '/pulls/275') return Response.json({...pr,state:'open',changed_files:1,head:{...pr.head,ref:'feature'}});
    if (path === '/pulls/275/files?per_page=100&page=1') return Response.json([{filename:'components/Journey.tsx'}]);
    if (path === `/commits/${pr.head.sha}/statuses?per_page=100`) return Response.json([]);
    if (path === `/statuses/${pr.head.sha}`) {
      writes.push(JSON.parse(options.body));
      return Response.json({});
    }
    return Response.json(await github(path));
  };
  await aiReview({env,fetcher});
  await chromatic({env,fetcher,args:[]});
  assert.deepEqual(writes.map(item => item.context), ['AI visual review','Chromatic']);
  for (const item of writes) {
    assert.equal(item.state,'success');
    assert.equal(item.description,`PR275 ${pr.base.sha}: reused from ${previous}`);
  }
});

test('documentation cannot be reused when a PR can consume it', async () => {
  const {github,blob,trees} = fixture();
  for (const code of ["import Details from '../docs/presentation-previews.md'", "import fs from 'node:fs'", 'import(path)']) {
    blob.size = Buffer.byteLength(code);
    blob.content = Buffer.from(code).toString('base64');
    assert.equal(await reusableParent(github,pr,repository,true),undefined);
  }
  for (const index of [1,3]) trees[index].tree[0].path = 'next.config.ts';
  assert.equal(await reusableParent(github,pr,repository,true),undefined);
});
