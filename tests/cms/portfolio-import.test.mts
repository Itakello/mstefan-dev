import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';

test('first import publishes linked technologies and a repeat keeps both project states', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'portfolio-import-'));
  const env = { ...process.env, NODE_ENV: 'production', PAYLOAD_DATA_DIR: dir, PAYLOAD_SECRET: randomBytes(32).toString('hex') };
  const input = join(dir, 'input.json');
  try {
    await writeFile(input, JSON.stringify({
      projects: ['Added', 'To Add'].map((Status, i) => ({ Name: 'Project ' + i, Status, Year: i === 0 ? 2024 : null, url: 'row' + i, Summary: 'One', 'Summary IT': 'Uno', 'Website URL': 'https://example.org/' })),
      stack: [{ Name: 'Python' }],
      mapping: {
        technologies: [{ name: 'Python', slug: 'python', category: 'Languages & Markup', iconKey: 'simple-icons:python' }],
        projects: { row0: { slug: 'example', technologies: [{ technology: 'Python', importance: 'primary' }] }, row1: { slug: 'draft', technologies: [] } },
      },
    }));
    execFileSync(process.execPath, ['node_modules/payload/bin.js', 'migrate'], { env });
    for (let run = 0; run < 2; run++) {
      execFileSync(process.execPath, ['--import', 'tsx', 'scripts/import-portfolio.mjs', input, '--apply'], { env });
      const db = new DatabaseSync(join(dir, '.payload-local.db'), { readOnly: true });
      try {
        assert.deepEqual(db.prepare('SELECT _status FROM technologies').all().map(row => row._status), ['published']);
        assert.deepEqual(db.prepare('SELECT _status FROM projects ORDER BY slug').all().map(row => row._status), ['draft', 'published']);
        assert.equal(db.prepare('SELECT count(*) n FROM projects_technologies JOIN technologies ON technologies.id = technology_id').get()?.n, 1);
      } finally { db.close(); }
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});
