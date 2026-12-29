import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const sha = value => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value);
const isolated = path => /^(README\.md|docs\/[a-z0-9-]+\.md|deploy\/event\/[a-z_]+\.py)$/.test(path);

// Visual fixtures run from the checkout, outside the Docker build context and PR preview publisher.
const visualInfrastructure = new Set([
  '.dockerignore',
  '.github/workflows/private-preview-image.yml',
  '.github/workflows/publish-private-preview-image.yml',
  'scripts/pr-preview/private-registry.mjs',
  'scripts/pr-preview/private-registry.test.mjs',
  'scripts/pr-preview/publish-private-image.py',
  'scripts/pr-preview/test_publish_private_image.py',
]);

function entries(response) {
  if (response?.truncated !== false || !Array.isArray(response.tree)) return null;
  const files = new Map();
  for (const {path, type, sha: id, mode} of response.tree) {
    if (type === 'tree') continue;
    if (!path || !sha(id) || !mode || files.has(path)) return null;
    files.set(path, mode + ':' + id);
  }
  return files.size ? files : null;
}

// Compare both sides of the merge, including deletions, renames and file modes.
export function equivalentUpdate(...trees) {
  return equivalentTrees(trees, false);
}

function equivalentTrees(trees, visual) {
  const maps = trees.map(entries);
  if (maps.some(map => !map)) return false;
  const [oldBase, oldHead, base, head] = maps;
  let changed = false;
  let deploymentChanged = false;
  let deploymentInPR = false;
  for (const path of new Set(maps.flatMap(map => [...map.keys()]))) {
    if (oldBase.get(path) === base.get(path)) {
      if (oldHead.get(path) !== head.get(path)) return false;
      const infrastructure = visual && /^(scripts\/pr-preview\/|\.github\/|Dockerfile$|\.dockerignore$)/.test(path);
      if ((path.startsWith('deploy/') || infrastructure) && head.get(path) !== base.get(path)) deploymentInPR = true;
      continue;
    }
    const visualOnly = visual && visualInfrastructure.has(path);
    if (!isolated(path) && !visualOnly) return false;
    if (oldBase.get(path) !== oldHead.get(path) || base.get(path) !== head.get(path)) return false;
    if ([oldBase, base].some(map => map.has(path) && !map.get(path).startsWith('100644:'))) return false;
    if (path.startsWith('deploy/event/') || visualOnly) deploymentChanged = true;
    changed = true;
  }
  return changed && !(deploymentChanged && deploymentInPR);
}

export function priorVisualStatuses(statuses, number, base) {
  if (!Array.isArray(statuses) || statuses.length >= 100) return false;
  const marker = `PR${number} ${base}: `;
  return [['AI visual review', /^complete review: [1-9]\d* captures$/], ['Chromatic', /^[1-9]\d* visual tests passed$/]]
    .every(([context, verdict]) => {
      const latest = statuses.find(status => status.context === context);
      if (latest?.creator?.id !== 41898282 || latest.state !== 'success' || !latest.description?.startsWith(marker)) return false;
      const result = latest.description.slice(marker.length);
      return verdict.test(result) || /^reused from [0-9a-f]{40}$/.test(result);
    });
}

// The Next.js Markdown loader makes prose a possible page input. Only accept
// inspectable changes in known source areas, with no document or dynamic file access.
async function independentSources(github, trees, visual) {
  const [oldBase, oldHead, base] = trees;
  const original = entries(oldBase);
  const entriesBase = entries(base);
  const changed = [...new Set([...original.keys(), ...entriesBase.keys()])]
    .filter(path => original.get(path) !== entriesBase.get(path));
  const infrastructureChanged = visual && changed.some(path => visualInfrastructure.has(path));
  if (!infrastructureChanged && !changed.some(path => path.endsWith('.md'))) return true;
  const sources = [];
  for (const [path, value] of entries(oldHead)) {
    if (original.get(path) === value) continue;
    if (!value.startsWith('100644:')) return false;
    if (/\.(?:png|jpg|webp|gif|ico|md)$/.test(path)) continue;
    if (!/^(?:app|components|lib|e2e|tests|workshop)\/.+\.(?:[jt]sx?|mjs|css)$/.test(path)) return false;
    sources.push(value.slice(7));
  }
  if (sources.length > 12) return false;
  for (const id of sources) {
    const blob = await github(`/git/blobs/${id}`);
    if (blob.sha !== id || blob.encoding !== 'base64' || blob.size > 256 * 1024) return false;
    const bytes = Buffer.from(blob.content, 'base64');
    if (infrastructureChanged && /pr-preview|dockerignore|Dockerfile|\.github/.test(bytes.toString())) return false;
    if (bytes.length !== blob.size || /\.md\b|\bdocs\b|\breadme\b|\bfs\b|readFile|readdir|glob|\b(?:require|import)\s*\(/i.test(bytes.toString())) return false;
  }
  return true;
}

async function passedCheck(github, repository, previous, visual, branch) {
  const name = visual ? 'Visual review gate' : 'verify';
  const checks = await github(`/commits/${previous}/check-runs?check_name=${encodeURIComponent(name)}&per_page=100`);
  if (checks.total_count !== 1) return false;
  const check = checks.check_runs[0];
  if (check.app?.id !== 15368 || check.head_sha !== previous || check.name !== name || check.conclusion !== 'success') return false;
  const prefix = `https://github.com/${repository}/actions/runs/`;
  if (!check.details_url.startsWith(prefix)) return false;
  const match = /^(\d+)\/job\/\d+$/.exec(check.details_url.slice(prefix.length));
  if (!match) return false;
  const run = await github(`/actions/runs/${match[1]}`);
  return run.head_repository?.full_name === repository && run.head_branch === branch &&
    run.head_sha === previous && run.event === 'pull_request' && run.check_suite_id === check.check_suite.id &&
    run.path === `.github/workflows/${visual ? 'visual-review' : 'ci'}.yml`;
}

export async function reusableParent(github, pr, repository, visual, before) {
  if (pr.base.ref !== 'master' || pr.base.repo.full_name !== repository || pr.head.repo?.full_name !== repository ||
      !sha(pr.head.sha) || !sha(pr.base.sha) || pr.labels.some(label => label.name === 'visual-review')) return;
  const head = pr.head.sha, base = pr.base.sha;
  const {parents} = await github(`/git/commits/${head}`);
  if (parents.length !== 2 || parents[1].sha !== base) return;
  const previous = parents[0].sha;
  if (!sha(previous) || (before && previous !== before)) return;
  const comparison = await github(`/compare/${previous}...${base}?per_page=1`);
  const oldBase = comparison.merge_base_commit.sha;
  if (!sha(oldBase) || oldBase === base || oldBase === previous) return;
  if (!(await passedCheck(github, repository, previous, visual, pr.head.ref))) return;
  if (visual && !priorVisualStatuses(await github(`/commits/${previous}/statuses?per_page=100`), pr.number, oldBase)) return;
  const trees = await Promise.all([oldBase, previous, base, head].map(id => github(`/git/trees/${id}?recursive=1`)));
  if (!equivalentTrees(trees, visual)) return;
  if (await independentSources(github, trees, visual)) return previous;
}

// A producer step is only a hint. Privileged consumers repeat the proof using trusted code.
export async function visualReuse(github, pr, repository, run) {
  if (run.run_attempt !== 1 || pr.base.ref !== 'master') return;
  const jobs = await github(`/actions/runs/${run.id}/attempts/1/jobs?per_page=100`);
  if (!jobs.jobs.some(job => job.name === 'Classify UI impact' &&
    job.steps.some(step => step.name === 'Reuse verified visual inputs' && step.conclusion === 'success'))) return;
  if (!jobs.jobs.some(job => job.name === 'Playwright journey and screenshot consistency' && job.conclusion === 'skipped')) {
    throw new Error('Inconsistent visual verification mode');
  }
  const previous = await reusableParent(github, pr, repository, true);
  if (!previous) throw new Error('Base update evidence changed. Rerun the complete Visual review workflow.');
  return previous;
}

async function main(env) {
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  if (event.action !== 'synchronize' || env.GITHUB_RUN_ATTEMPT !== '1' || !sha(event.before)) return;
  const github = async path => {
    const response = await fetch(`https://api.github.com/repos/${env.GITHUB_REPOSITORY}${path}`, {
      headers: {Authorization: `Bearer ${env.GITHUB_TOKEN}`}, signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error(`GitHub returned ${response.status}`);
    return response.json();
  };
  const previous = await reusableParent(github, event.pull_request, env.GITHUB_REPOSITORY, process.argv[2] === 'visual', event.before);
  if (!previous) return;
  appendFileSync(env.GITHUB_STEP_SUMMARY, `Unchanged inputs verified against [${previous}](https://github.com/${env.GITHUB_REPOSITORY}/commit/${previous}/checks).\n`);
  appendFileSync(env.GITHUB_OUTPUT, `previous=${previous}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.env).catch(error => console.warn('Running full verification:', error.message));
}
