import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const workflow = name => readFileSync(new URL(`../.github/workflows/${name}.yml`, import.meta.url), 'utf8');
const job = (file, id) => workflow(file).split(`\n  ${id}:\n`)[1].split(/\n  [\w-]+:/)[0];
const full = "github.event.action != 'edited' || github.event.changes.base";
const text = "github.event.action == 'edited' && !github.event.changes.base";

test('text edits validate policy without replacing required checks, and retargets still run them', () => {
  assert.match(job('ci', 'policy-gate'), /^    if: github.event_name == 'pull_request'\n/);
  for (const [file, id, name = id] of [
    ['ci', 'project-technologies'], ['ci', 'docs-workflow-integrity'], ['ci', 'verify'],
    ['visual-review', 'gate', 'Visual review gate'],
  ]) {
    const body = job(file, id);
    assert.ok(body.includes(`${text} && '${name} (text edit)' || '${name}'`), id);
    assert.ok(body.includes(full), id);
  }
  for (const [file, id] of [
    ['visual-review', 'classify'], ['ai-visual-review-pending', 'pending'],
    ['managed-review', 'reconcile'], ['pr-previews', 'preview'],
  ]) assert.ok(job(file, id).includes(full), id);
});

test('text edits leave running reviews alone and never start downstream review jobs', () => {
  for (const file of ['visual-review', 'ai-visual-review-pending']) {
    assert.ok(workflow(file).includes(`${text} && github.run_id || github.event.pull_request.number`));
  }
  for (const file of ['visual-review', 'pr-previews']) {
    assert.doesNotMatch(workflow(file), /^run-name:/m);
  }
  for (const [file, id] of [
    ['ai-visual-review', 'review'], ['chromatic', 'publish'], ['codex-ui-exploration', 'explore'],
  ]) {
    const check = file === 'ai-visual-review' ? "!= 'skipped'" : "== 'success'";
    assert.ok(job(file, id).includes(`github.event.workflow_run.conclusion ${check}`));
    assert.ok(job(file, id).includes('    concurrency:'));
  }
});
