import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const workflow = name => readFileSync(new URL(`../.github/workflows/${name}.yml`, import.meta.url), 'utf8');
const job = (file, id) => workflow(file).split(`\n  ${id}:\n`)[1].split(/\n  [\w-]+:/)[0];
const full = "github.event.action != 'edited' || github.event.changes.base";
const text = "github.event.action == 'edited' && !github.event.changes.base";

test('metadata edits cannot replace the last required check suite, even after failure', () => {
  for (const file of ['ci', 'visual-review']) {
    const source = workflow(file);
    const events = source.match(/\n  pull_request:\n    types: \[([^\]]+)\]/)[1].split(', ');
    for (const event of ['opened', 'synchronize', 'reopened']) assert.ok(events.includes(event), event);
    assert.ok(!events.includes('edited'), file);
  }
  for (const [file, id, name = id] of [
    ['ci', 'project-technologies'], ['ci', 'docs-workflow-integrity'], ['ci', 'verify'],
    ['visual-review', 'gate', 'Visual review gate'],
  ]) {
    assert.ok(job(file, id).includes(`    name: ${name}\n`), id);
  }
});

test('retargeting still invalidates stale evidence while text edits leave it alone', () => {
  assert.match(workflow('ai-visual-review-pending'), /pull_request_target:\n    types: \[[^\]]*edited/);
  for (const [file, id] of [
    ['ai-visual-review-pending', 'pending'],
    ['managed-review', 'reconcile'], ['pr-previews', 'preview'],
  ]) assert.ok(job(file, id).includes(full), id);
});

test('text edits leave running reviews alone and never start downstream review jobs', () => {
  assert.ok(workflow('ai-visual-review-pending').includes(`${text} && github.run_id || github.event.pull_request.number`));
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
