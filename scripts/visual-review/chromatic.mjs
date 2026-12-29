import { visualReuse } from './base-update.mjs';
import { appendFileSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { classifyVisualReview } from './classify.mjs';
import { verifyRevision, verifyEvidence } from './ai-review.mjs';

export const CONTEXT = 'Chromatic';
const MAX_STORIES = 40;
const MAX_ARCHIVE = 100 * 1024 * 1024;
const WAITING = 'awaiting current head/base visual evidence';
const OWNER_ID = 36858457;
const marker = pr => `PR${pr.number} ${pr.base.sha}: `;
const ensure = (condition, message) => { if (!condition) throw new Error(message); };
const sha = value => /^[a-f0-9]{40}$/.test(value ?? '');

export function workshopStoryIds(index) {
  const ids = Object.values(index.entries ?? {}).filter(entry => entry.type === 'story').map(entry => entry.id).sort();
  ensure(ids.length >= 11 && ids.length <= MAX_STORIES && new Set(ids).size === ids.length && ids.every(id => /^[a-z0-9-]+$/.test(id)), 'Invalid Chromatic Workshop inventory');
  return ids;
}

export function verifyMatrix(result, count) {
  ensure(Number.isSafeInteger(count) && count >= 11 && count <= MAX_STORIES && result.outcome === 'success' && result.code === '0' && Number(result.specCount) === count && Number(result.testCount) === count * 4 && Number(result.captureCount) === count * 4 && result.errorCount === '0' && result.ignoredCount === '0' && result.pendingCount === '0', 'Chromatic did not pass the complete four-mode matrix');
}

export function reuseBranchBaseline(pr, previous, manual) {
  return manual && ['failure','success'].includes(previous?.state) &&
    previous.description?.startsWith(marker(pr)) &&
    previous.target_url?.startsWith('https://www.chromatic.com/build?');
}

function sameRevision(pr, identity, repository) {
  return pr.state === 'open' && pr.base?.repo?.full_name === repository && pr.number === identity.number && pr.head?.sha === identity.head && pr.base?.sha === identity.base;
}

export function prepareHistory(head, directory, execute = execFileSync) {
  ensure(sha(head), 'Invalid Chromatic history SHA');
  // Chromatic walks git rev-list HEAD even with chromaticSha set. Keep PR files out of the trusted checkout.
  execute('git', ['worktree', 'add', '--detach', '--no-checkout', directory, head]);
  copyFileSync('package.json', join(directory, 'package.json'));
  ensure(execute('git', ['rev-parse', 'HEAD'], {cwd: directory, encoding: 'utf8'}).trim() === head, 'Invalid Chromatic history head');
}

export async function main({env = process.env, fetcher = fetch, execute = execFileSync, args = process.argv.slice(2)} = {}) {
  const repository = env.GITHUB_REPOSITORY;
  ensure(/^[\w.-]+\/[\w.-]+$/.test(repository), 'Invalid repository');
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  const identityPath = join(env.RUNNER_TEMP, 'chromatic-revision.json');
  async function github(path, options = {}) {
    const response = await fetcher(`https://api.github.com/repos/${repository}${path}`, {...options, headers: {Authorization:`Bearer ${env.GITHUB_TOKEN}`, Accept:'application/vnd.github+json','Content-Type':'application/json'}, signal:AbortSignal.timeout(30000)});
    ensure(response.ok, `GitHub request failed (${response.status})`);
    if (options.binary) {
      const data = Buffer.from(await response.arrayBuffer());
      ensure(data.length <= MAX_ARCHIVE, 'Chromatic artifact download exceeds limit');
      return data;
    }
    return response.json();
  }
  const status = (pr, state, description, targetUrl) => github(`/statuses/${pr.head.sha}`, {method:'POST', body:JSON.stringify({context:CONTEXT,state,description:`${marker(pr)}${description}`.slice(0,140),target_url:targetUrl ?? `https://github.com/${repository}/actions/runs/${env.GITHUB_RUN_ID}`})});
  const output = values => appendFileSync(env.GITHUB_OUTPUT, Object.entries(values).map(([key,value]) => `${key}=${value}\n`).join(''));
  const latest = async pr => {
    const statuses = await github(`/commits/${pr.head.sha}/statuses?per_page=100`);
    ensure(Array.isArray(statuses), 'Invalid Chromatic status history');
    return statuses.find(entry => entry.context === CONTEXT);
  };
  if (args.includes('--invalidate')) {
    ensure(env.GITHUB_EVENT_NAME === 'pull_request_target' && Number.isSafeInteger(event.pull_request?.number), 'Untrusted Chromatic invalidation event');
    const pr = await github(`/pulls/${event.pull_request.number}`);
    if (pr.state === 'closed') return;
    ensure(pr.base?.repo?.full_name === repository && sha(pr.head?.sha) && sha(pr.base?.sha), 'Invalid Chromatic PR');
    if (!(await latest(pr))?.description?.startsWith(marker(pr))) await status(pr,'pending',WAITING);
    return;
  }
  if (args.includes('--count')) {
    const index = JSON.parse(readFileSync(join(env.CHROMATIC_BUILD_DIR,'index.json'),'utf8'));
    const project = JSON.parse(readFileSync(join(env.CHROMATIC_BUILD_DIR,'project.json'),'utf8'));
    ensure(project.renderer === '@storybook/react' && /^\d+\.\d+\.\d+$/.test(project.storybookVersion), 'Invalid Workshop runtime version');
    output({count:workshopStoryIds(index).length,storybook_version:`${project.renderer}@${project.storybookVersion}`});
    return;
  }
  if (args.includes('--settle')) {
    const identity = JSON.parse(readFileSync(identityPath,'utf8'));
    let pr;
    if (identity.number) {
      pr = await github(`/pulls/${identity.number}`);
      ensure(sameRevision(pr,identity,repository), 'Chromatic PR changed during publication');
    }
    try {
      verifyMatrix({outcome:env.CHROMATIC_OUTCOME,code:env.CHROMATIC_CODE,specCount:env.CHROMATIC_SPEC_COUNT,testCount:env.CHROMATIC_TEST_COUNT,captureCount:env.CHROMATIC_CAPTURE_COUNT,errorCount:env.CHROMATIC_ERROR_COUNT,ignoredCount:env.CHROMATIC_IGNORED_COUNT,pendingCount:env.CHROMATIC_PENDING_COUNT},Number(env.CHROMATIC_EXPECTED_STORIES));
      execute('python3',['scripts/visual-review/verify-chromatic-report.py',join(env.CHROMATIC_BUILD_DIR,'index.json'),join(env.RUNNER_TEMP,'chromatic-results.xml')]);
    } catch (error) {
      if (pr) await status(pr,'failure','visual changes or incomplete matrix; review Chromatic and rerun',env.CHROMATIC_BUILD_URL || undefined);
      throw error;
    }
    if (pr) await status(pr,'success',`${env.CHROMATIC_TEST_COUNT} visual tests passed`,env.CHROMATIC_BUILD_URL || undefined);
    return;
  }
  const sourceId = event.workflow_run?.id ?? event.inputs?.source_run_id;
  if (!sourceId) {
    ensure(['push','workflow_dispatch'].includes(env.GITHUB_EVENT_NAME) && env.GITHUB_REF === `refs/heads/${event.repository.default_branch}`, 'Untrusted Chromatic baseline event');
    const head = execute('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
    ensure(sha(head), 'Invalid Chromatic baseline SHA');
    const branch = await github(`/branches/${event.repository.default_branch}`);
    if (branch.commit.sha !== head) return;
    if (env.GITHUB_EVENT_NAME === 'push' && sha(event.before) && !/^0+$/.test(event.before)) {
      const paths = execute('git',['diff','--name-only','-z',event.before,head],{encoding:'utf8'}).split('\0');
      if (!classifyVisualReview(paths).run) return;
    }
    writeFileSync(identityPath,JSON.stringify({head}));
    output({ready:true,baseline:true,head,branch:event.repository.default_branch,slug:repository,build_dir:'.artifacts/workshop'});
    return;
  }
  ensure(/^\d+$/.test(String(sourceId)), 'Invalid Chromatic source run');
  const run = await github(`/actions/runs/${sourceId}`);
  ensure(run.conclusion === 'success' && run.pull_requests.length === 1, 'Missing successful PR visual producer');
  const pr = await github(`/pulls/${run.pull_requests[0].number}`);
  verifyRevision(pr,run,repository);
  ensure(sha(pr.head.sha) && sha(pr.base.sha) && /^[\w.-]+\/[\w.-]+$/.test(pr.head.repo?.full_name) && !/[\r\n]/.test(pr.head.ref), 'Invalid Chromatic source revision');
  const identity = {number:pr.number,head:pr.head.sha,base:pr.base.sha};
  const manual = env.GITHUB_EVENT_NAME === 'workflow_dispatch' || env.GITHUB_RUN_ATTEMPT !== '1';
  if (manual) {
    ensure(repository === 'mstefan-dev/mstefan-dev' && /^[1-9]\d*$/.test(env.GITHUB_RUN_ID ?? '') && /^[1-9]\d*$/.test(env.GITHUB_RUN_ATTEMPT ?? ''), 'Invalid Chromatic retry identity');
    const publication = await github(`/actions/runs/${env.GITHUB_RUN_ID}`);
    ensure(publication.id === Number(env.GITHUB_RUN_ID) && publication.run_attempt === Number(env.GITHUB_RUN_ATTEMPT) && publication.repository?.full_name === repository && publication.triggering_actor?.id === OWNER_ID && publication.triggering_actor.type === 'User' && publication.triggering_actor.login === env.GITHUB_TRIGGERING_ACTOR, 'Only repository owner can rerun Chromatic publication');
  }
  const files = [];
  for (let page=1; page<=10; page++) {
    const batch = await github(`/pulls/${pr.number}/files?per_page=100&page=${page}`);
    ensure(Array.isArray(batch), 'Invalid PR file inventory');
    files.push(...batch);
    if (batch.length < 100) break;
  }
  ensure(files.length === pr.changed_files && files.length < 1000, 'PR file inventory truncated');
  if (!classifyVisualReview(files.flatMap(file => [file.filename,file.previous_filename].filter(Boolean)),{force:pr.labels.some(label=>label.name==='visual-review')}).run) {
    ensure(sameRevision(await github(`/pulls/${pr.number}`),identity,repository), 'Chromatic PR changed during classification');
    await status(pr,'success','no UI-impacting paths changed');
    return;
  }
  const previous = await latest(pr);
  if (!manual && previous?.description?.startsWith(marker(pr)) && ![WAITING,'no UI-impacting paths changed'].includes(previous.description.slice(marker(pr).length))) return;
  if (!manual) {
    const source = await visualReuse(github, pr, repository, run);
    if (source) {
      ensure(sameRevision(await github(`/pulls/${pr.number}`),identity,repository), 'Chromatic PR changed during base update');
      await status(pr,'success',`reused from ${source}`,`https://github.com/${repository}/commit/${source}/checks`);
      return;
    }
  }
  await status(pr,'pending','validating prebuilt Workshop');
  try {
    const artifacts = await github(`/actions/runs/${run.id}/artifacts?per_page=100`);
    ensure(artifacts.total_count === artifacts.artifacts.length, 'Chromatic artifact listing truncated');
    const matches = artifacts.artifacts.filter(item=>item.name === `chromatic-workshop-pr-${pr.number}-${identity.head}` && !item.expired);
    ensure(matches.length === 1 && matches[0].size_in_bytes <= MAX_ARCHIVE, 'Missing or oversized Chromatic Workshop artifact');
    const archive=join(env.RUNNER_TEMP,'chromatic-workshop.zip'), root=join(env.RUNNER_TEMP,'chromatic-workshop');
    writeFileSync(archive,await github(`/actions/artifacts/${matches[0].id}/zip`,{binary:true}));
    execute('python3',['scripts/visual-review/read-chromatic-build.py',root,archive]);
    const metadata = JSON.parse(readFileSync(join(root,'playwright/evidence/metadata.json'),'utf8'));
    const ids = workshopStoryIds(JSON.parse(readFileSync(join(root,'workshop/index.json'),'utf8')));
    verifyEvidence(metadata,metadata.captures,pr,run,repository,{workshopRequired:true});
    ensure(JSON.stringify(ids) === JSON.stringify([...metadata.workshopStoryIds].sort()), 'Chromatic story inventory does not match producer');
    execute('git',['fetch','--no-tags','origin',`refs/pull/${pr.number}/head`]);
    ensure(execute('git',['rev-parse','FETCH_HEAD'],{encoding:'utf8'}).trim() === identity.head, 'Chromatic head changed while fetching');
    const history = join(env.RUNNER_TEMP, 'chromatic-history');
    prepareHistory(identity.head, history, execute);
    ensure(sameRevision(await github(`/pulls/${pr.number}`),identity,repository), 'Chromatic PR changed before upload');
    writeFileSync(identityPath,JSON.stringify(identity));
    output({ready:true,baseline:false,head:identity.head,branch:pr.head.ref,slug:pr.head.repo.full_name,working_dir:history,build_dir:join(root,'workshop'),reuse_branch_baseline:Boolean(reuseBranchBaseline(pr,previous,manual))});
  } catch (error) {
    if (sameRevision(await github(`/pulls/${pr.number}`),identity,repository)) await status(pr,'error','Workshop preparation failed');
    throw error;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(error=>{console.error(error.message);process.exitCode=1;});
