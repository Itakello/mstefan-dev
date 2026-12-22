import test from 'node:test';
import assert from 'node:assert/strict';
import { planPortfolioImport } from '../scripts/import-portfolio-plan.mjs';

const project = { url: 'row1', Name: 'Sample', Status: 'Added', Summary: 'One<br /><br />Two', 'Summary IT': 'Uno' };
const source = {
  stack: [{ Name: 'Python' }],
  projects: [project, { ...project, url: 'row2', Status: 'To Add' }, { url: 'row3', Status: 'Removed' }],
  mapping: {
    technologies: [{ name: 'Python', slug: 'python', category: 'Languages & Markup', iconKey: 'simple-icons:python' }],
    projects: {
      row1: { slug: 'sample', technologies: [{technology: 'Python', importance: 'primary'}] },
      row2: { slug: 'draft', timelineDate: '2024-07-08', technologies: [] },
      row3: null,
    },
  },
};

test('imports reviewed links and localized copy while preserving drafts and exclusions', () => {
  const { projects } = planPortfolioImport(source);
  assert.deepEqual(projects.map(p => p.timelineDate), [undefined, '2024-07-08']);
  assert.deepEqual(projects.map(p => p.publish), [true, false]);
  assert.equal(projects[0].copy.en.summary, 'One\n\nTwo');
  assert.equal(projects[0].copy.it.summary, 'Uno');
  assert.equal(projects[0].technologies[0].technology, 'Python');
});

test('rejects unreviewed sources and missing translations', () => {
  assert.throws(() => planPortfolioImport({ ...source, stack: [{Name:'Unknown'}] }), /Unclassified/);
  assert.throws(() => planPortfolioImport({ ...source, projects: [{ ...project, url: 'other' }] }), /Unreviewed/);
  assert.throws(() => planPortfolioImport({ ...source, projects: [{ ...project, Summary: '' }, ...source.projects.slice(1)] }), /translation/);
});

test('recovers Markdown links spanning serialized preview JSON fields', () => {
  const row = { ...project, 'Preview images': '\\[\\{"url":"[https://example.com/image\\_one.png","label":"Five](https://example.com/image_one.png%22,%22label%22:%22Five) views","labelIT":"Cinque viste"\\}\\]' };
  assert.deepEqual(planPortfolioImport({ ...source, projects: [row, ...source.projects.slice(1)] }).projects[0].images, [{ url: 'https://example.com/image_one.png', label: 'Five views', labelIT: 'Cinque viste' }]);
});
