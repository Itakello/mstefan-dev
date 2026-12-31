import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { readFileSync, readdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { main, prepareHistory, verifyMatrix, workshopStoryIds, reuseBranchBaseline } from '../scripts/visual-review/chromatic.mjs';

const repository = 'mstefan-dev/mstefan-dev';
const head = 'a'.repeat(40), base = 'b'.repeat(40);
const pr = {number:12,state:'open',head:{sha:head,ref:'feature',repo:{full_name:repository}},base:{sha:base,repo:{full_name:repository}},labels:[],changed_files:1};
const run = {id:123,repository:{full_name:repository},name:'Visual review',path:'.github/workflows/visual-review.yml',event:'pull_request',status:'completed',conclusion:'success',head_sha:head,pull_requests:[{number:12,head:{sha:head},base:{sha:base}}]};
const statusMarker = `PR12 ${base}: `;
const matrix = {outcome:'success',code:'0',specCount:'15',testCount:'60',captureCount:'60',errorCount:'0',ignoredCount:'0',pendingCount:'0'};

test('only an owner-requested retry with provider evidence for the current revision reuses the branch baseline', () => {
  const previous = {state:'failure',description:`${statusMarker}visual changes or incomplete matrix; review Chromatic and rerun`,target_url:'https://www.chromatic.com/build?appId=example&number=11'};
  assert.equal(reuseBranchBaseline(pr,previous,true),true);
  assert.equal(reuseBranchBaseline(pr,{...previous,state:'success'},true),true);
  assert.equal(reuseBranchBaseline(pr,previous,false),false);
  for (const candidate of [undefined,{...previous,state:'pending'},{...previous,description:'PR12 oldbase: visual changes or incomplete matrix'},{...previous,target_url:'https://github.com/actions/runs/123'}]) {
    assert.equal(Boolean(reuseBranchBaseline(pr,candidate,true)),false);
  }
});

test('Chromatic needs every current story in all four modes and no ignored, pending or failed results', () => {
  assert.doesNotThrow(()=>verifyMatrix(matrix,15));
  for(const incomplete of [{outcome:'failure'},{code:'1'},{testCount:'59'},{captureCount:'56'},{specCount:'14'},{errorCount:'1'},{ignoredCount:'1'},{pendingCount:'1'}]) {
    assert.throws(()=>verifyMatrix({...matrix,...incomplete},15),/complete four-mode matrix/);
  }
  assert.throws(()=>verifyMatrix({...matrix,specCount:'0',testCount:'0',captureCount:'0'},0),/complete four-mode matrix/);
});

test('Workshop index rejects missing, duplicate, malformed and oversized story inventories', () => {
  const index = count=>({entries:Object.fromEntries(Array.from({length:count},(_,i)=>[i,{type:'story',id:`workshop-story-${i}`}]))});
  assert.equal(workshopStoryIds(index(15)).length,15);
  for(const count of [0,10,41]) assert.throws(()=>workshopStoryIds(index(count)),/inventory/);
  const duplicate=index(15);duplicate.entries[0].id=duplicate.entries[1].id;
  assert.throws(()=>workshopStoryIds(duplicate),/inventory/);
  const invalid=index(15);invalid.entries[0].id='../../invalid';
  assert.throws(()=>workshopStoryIds(invalid),/inventory/);
});

function fixture(callback) {
  const directory=mkdtempSync(join(tmpdir(),'chromatic-review-'));
  const event={workflow_run:{id:123},repository:{owner:{login:'mstefan-dev',type:'Organization'},default_branch:'master'}};
  const env = {GITHUB_REPOSITORY:repository,GITHUB_EVENT_PATH:join(directory,'event.json'),GITHUB_EVENT_NAME:'workflow_run',GITHUB_RUN_ID:'200',GITHUB_RUN_ATTEMPT:'1',GITHUB_TRIGGERING_ACTOR:'Itakello',GITHUB_OUTPUT:join(directory,'output.txt'),RUNNER_TEMP:directory};
  writeFileSync(env.GITHUB_EVENT_PATH,JSON.stringify(event));
  return Promise.resolve().then(()=>callback({directory,event,env})).finally(()=>rmSync(directory,{recursive:true,force:true}));
}
function githubFixture(overrides={},statuses=[]) {
  const writes=[];
  const fetcher=async (url,options={})=>{
    const path=new URL(url).pathname.replace(`/repos/${repository}`,'');
    if(options.method==='POST') {writes.push({path,...JSON.parse(options.body)}); return new Response('{}');}
    const responses={'/actions/runs/123':run,'/pulls/12':pr,['/commits/'+head+'/statuses']:statuses,'/pulls/12/files':[{filename:'components/Header.tsx'}],'/actions/runs/123/artifacts':{total_count:0,artifacts:[]},...overrides};
    assert.ok(Object.hasOwn(responses,path),`unexpected GET ${path}`);
    return new Response(JSON.stringify(responses[path]));
  };
  return {fetcher,writes};
}

const publication = {id:200,run_attempt:2,repository:{full_name:repository},actor:{id:999},triggering_actor:{id:36858457,login:'Itakello',type:'User'}};

test('only the verified owner can retry or manually publish after organization transfer', async()=>{
  for (const [eventName,attempt] of [['workflow_run',2],['workflow_dispatch',1]]) await fixture(async({env})=>{
    Object.assign(env,{GITHUB_EVENT_NAME:eventName,GITHUB_RUN_ATTEMPT:String(attempt)});
    const {fetcher,writes}=githubFixture({'/actions/runs/200':{...publication,run_attempt:attempt},'/pulls/12/files':[{filename:'README.md'}]});
    await main({env,fetcher,args:[]});
    assert.equal(writes.length,1);
    assert.equal(writes[0].state,'success');
  });
});

test('owner authorization rejects a different triggering user and mismatched run identity before writing', async()=>{
  for (const override of [
    {triggering_actor:{id:999,login:'Itakello',type:'User'},actor:publication.triggering_actor},
    {triggering_actor:{...publication.triggering_actor,login:'another-user'}},
    {triggering_actor:{...publication.triggering_actor,type:'Bot'}},
    {triggering_actor:undefined}, {id:201}, {run_attempt:1}, {repository:{full_name:'another/repo'}},
  ]) await fixture(async({env})=>{
    env.GITHUB_RUN_ATTEMPT='2';
    const {fetcher,writes}=githubFixture({'/actions/runs/200':{...publication,...override}});
    await assert.rejects(main({env,fetcher,args:[]}),/Only repository owner/);
    assert.equal(writes.length,0);
  });
});

test('owner verification fails closed when the current run cannot be verified', ()=>fixture(async({env})=>{
  env.GITHUB_RUN_ATTEMPT='2';
  const {fetcher,writes}=githubFixture();
  await assert.rejects(main({env,args:[],fetcher:(url,options)=>new URL(url).pathname.endsWith('/actions/runs/200') ? new Response('unavailable',{status:403}) : fetcher(url,options)}),/GitHub request failed \(403\)/);
  assert.equal(writes.length,0);
}));

test('stale producer cannot publish or change the current Chromatic status', ()=>fixture(async({env})=>{
  const {fetcher,writes}=githubFixture({'/pulls/12':{...pr,base:{...pr.base,sha:'c'.repeat(40)}}});
  await assert.rejects(main({env,fetcher,args:[]}),/Stale head\/base/);
  assert.equal(writes.length,0);
}));

test('Chromatic walks PR ancestors without checking out PR files or moving the trusted HEAD', ()=>fixture(({directory})=>{
  const env = {...process.env, GIT_CONFIG_GLOBAL:join(directory,'empty-config')};
  const git = (...args) => execFileSync('git', args, {cwd:directory, env, encoding:'utf8'}).trim();
  git('init','-q');
  const commit = message => {
    git('add','.');
    git('-c','user.name=Test','-c','user.email=test@example.com','commit','-qm',message);
    return git('rev-parse','HEAD');
  };
  writeFileSync(join(directory,'package.json'),'{}');
  const trusted = commit('trusted');
  writeFileSync(join(directory,'package.json'),'{"name":"untrusted"}');
  writeFileSync(join(directory,'chromatic.config.json'),'{}');
  const accepted = commit('accepted');
  writeFileSync(join(directory,'story.js'),'untrusted');
  const current = commit('current');
  git('switch','--detach','-q',trusted);
  const history = join(directory,'history');
  prepareHistory(current,history,(command,args,options)=>execFileSync(command,args,{cwd:directory,env,...options}));
  assert.deepEqual(readdirSync(history).sort(),['.git','package.json']);
  assert.deepEqual(readFileSync(join(history,'package.json')),readFileSync('package.json'));
  assert.equal(git('rev-parse','HEAD'),trusted);
  assert.equal(git('-C',history,'rev-list','HEAD','--not',trusted),`${current}\n${accepted}`);
}));

test('duplicate automatic producer does not republish a claimed matrix', ()=>fixture(async({env})=>{
  const {fetcher,writes}=githubFixture({},[{context:'Chromatic',description:`${statusMarker}validating prebuilt Workshop`}]);
  await main({env,fetcher,args:[]});
  assert.equal(writes.length,0);
}));

test('missing exact-head artifact fails closed without invoking Chromatic', ()=>fixture(async({env})=>{
  const {fetcher,writes}=githubFixture();
  await assert.rejects(main({env,fetcher,args:[]}),/Missing or oversized/);
  assert.deepEqual(writes.map(item=>item.state),['pending','error']);
}));

test('non-UI PR gets current-revision success without requesting a build', ()=>fixture(async({env})=>{
  const {fetcher,writes}=githubFixture({'/pulls/12/files':[{filename:'README.md'}]});
  await main({env,fetcher,args:[]});
  assert.equal(writes.length,1);
  assert.equal(writes[0].state,'success');
  assert.match(writes[0].description,/no UI-impacting/);
}));

test('Chromatic result checks the live head/base again before publishing', ()=>fixture(async({env,directory})=>{
  writeFileSync(join(directory,'chromatic-revision.json'),JSON.stringify({number:12,head,base}));
  Object.assign(env,{CHROMATIC_EXPECTED_STORIES:'15',CHROMATIC_OUTCOME:'success',CHROMATIC_CODE:'0',CHROMATIC_SPEC_COUNT:'15',CHROMATIC_TEST_COUNT:'60',CHROMATIC_CAPTURE_COUNT:'60',CHROMATIC_ERROR_COUNT:'0',CHROMATIC_IGNORED_COUNT:'0',CHROMATIC_PENDING_COUNT:'0',CHROMATIC_BUILD_DIR:directory});
  const {fetcher,writes}=githubFixture();
  const execute=(command,args)=>assert.deepEqual([command,args[0]],['python3','scripts/visual-review/verify-chromatic-report.py']);
  await main({env,fetcher,args:['--settle'],execute});
  assert.equal(writes[0].state,'success');
  const stale=githubFixture({'/pulls/12':{...pr,head:{...pr.head,sha:'c'.repeat(40)}}});
  await assert.rejects(main({env,fetcher:stale.fetcher,args:['--settle']}),/changed during publication/);
  assert.equal(stale.writes.length,0);
}));

test('provider report requires every exact story-mode identity and rejects unpassed or substituted modes',()=>fixture(({directory})=>{
  const index=join(directory,'index.json'), report=join(directory,'report.xml');
  writeFileSync(index,JSON.stringify({entries:{sample:{type:'story',title:'Workshop/Sample',name:'Test State'}}}));
  const modes=['Desktop dark','Desktop light','Mobile dark','Mobile light'];
  const writeReport=(names,extra='')=>writeFileSync(report,`<testsuites><testsuite>${names.map(name=>`<testcase classname="Workshop.Sample" name="Test State ${name}">${extra}</testcase>`).join('')}</testsuite></testsuites>`);
  const verify=()=>spawnSync('python3',['scripts/visual-review/verify-chromatic-report.py',index,report]);
  writeReport(modes);assert.equal(verify().status,0);
  writeReport([...modes.slice(0,3),'Mobile dark']);assert.notEqual(verify().status,0);
  writeReport(modes,'<skipped/>');assert.notEqual(verify().status,0);
  writeReport(modes,'<failure/>');assert.notEqual(verify().status,0);
}));

test('archive extraction rejects traversal, symbolic links and foreign entries', ()=>fixture(({directory})=>{
  const archive=join(directory,'artifact.zip');
  for(const [name,symlink] of [['workshop/assets/main.js',false],['../escape',false],['workshop/link',true],['untrusted.js',false],['workshop/.env',false]]) {
    const generated=spawnSync('python3',['-c',`import sys,zipfile,stat\nwith zipfile.ZipFile(sys.argv[1],'w') as archive:\n entry=zipfile.ZipInfo(sys.argv[2]); entry.external_attr=(stat.S_IFLNK|0o777)<<16 if sys.argv[3]=='true' else 0; archive.writestr(entry,'synthetic')`,archive,name,String(symlink)]);
    assert.equal(generated.status,0);
    const output=join(directory,`output-${name.replaceAll('/','_').replaceAll('.','_')}`);
    const result=spawnSync('python3',['scripts/visual-review/read-chromatic-build.py',output,archive]);
    assert.equal(result.status===0,name==='workshop/assets/main.js');
  }
}));

test('trusted workflow uses the prebuilt artifact, pinned action and no auto accept or zero-exit changes',()=>{
  const workflow=readFileSync(new URL('../.github/workflows/chromatic.yml',import.meta.url),'utf8');
  assert.match(workflow,/environment: chromatic/);
  assert.match(workflow,/chromaui\/action@[a-f0-9]{40}/);
  const inputs = workflow.split('uses: chromaui/action@')[1].split('        env:')[0];
  assert.match(inputs,/branchName: \$\{\{ steps.source.outputs.branch \}\}/);
  assert.match(inputs,/chromaticSha: \$\{\{ steps.source.outputs.head \}\}/);
  assert.match(inputs,/repositorySlug: \$\{\{ steps.source.outputs.slug \}\}/);
  assert.match(inputs,/workingDir: \$\{\{ steps.source.outputs.working_dir \|\| '\.' \}\}/);
  assert.match(workflow,/storybookBuildDir: \$\{\{ steps.source.outputs.build_dir \}\}/);
  for(const option of ['onlyChanged','autoAcceptChanges','exitZeroOnChanges','exitOnceUploaded']) assert.match(workflow,new RegExp(`${option}: false`));
  assert.match(workflow,/persist-credentials: false/);
  assert.match(workflow,/ignoreLastBuildOnBranch: \$\{\{ steps.source.outputs.reuse_branch_baseline != 'true' \}\}/);
  assert.match(workflow,/forceRebuild: \$\{\{ github.run_attempt > 1 \|\| github.event_name == 'workflow_dispatch' \}\}/);
  assert.doesNotMatch(workflow,/ref:.*(?:source.outputs.head|workflow_run.head_sha)/);
});
