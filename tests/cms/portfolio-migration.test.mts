import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { migrations } from '../../migrations/index';
import { SQLiteSyncDialect } from '@payloadcms/db-sqlite/drizzle/sqlite-core';

test('portfolio migration preserves existing CMS content and reverses its own schema', async () => {
  const db = new DatabaseSync(':memory:');
  const dialect = new SQLiteSyncDialect();
  const args = { db: { run: (query: Parameters<typeof dialect.sqlToQuery>[0]) => db.exec(dialect.sqlToQuery(query).sql), all: (query: Parameters<typeof dialect.sqlToQuery>[0]) => db.prepare(dialect.sqlToQuery(query).sql).all() } };
  try {
    for (const migration of migrations.slice(0, migrations.findIndex(migration => migration.name.endsWith('_portfolio')))) await migration.up(args as never);
    db.exec("INSERT INTO about (id, _status) VALUES (1, 'published'); INSERT INTO about_locales (id, title, _locale, _parent_id) VALUES (1, 'Preserved title', 'en', 1);");
    const before = db.prepare('SELECT * FROM about_locales').all();
    const migration = migrations.find(migration => migration.name.endsWith('_portfolio'))!;
    await migration.up(args as never);
    db.exec("INSERT INTO technologies (id, name, slug, category, icon_key, _status) VALUES (1, 'Python', 'python', 'Languages & Markup', 'simple-icons:python', 'published'); INSERT INTO projects (id, title, slug, _status) VALUES (1, 'Example', 'example', 'published'); INSERT INTO projects_technologies (id, _parent_id, _order, technology_id, importance) VALUES ('link', 1, 0, 1, 'primary');");
    assert.deepEqual(db.prepare('SELECT * FROM about_locales').all(), before);
    assert.equal(db.prepare('SELECT technology_id FROM projects_technologies').get()!.technology_id, 1);
    const metadata = migrations.find(item => item.name.endsWith('_project_experience'))!;
    await metadata.up(args as never);
    assert.equal(db.prepare('SELECT timeline_date FROM projects').get()!.timeline_date, null);
    db.exec("UPDATE projects SET timeline_date = '2024-07-04'");
    assert.equal(db.prepare('SELECT timeline_date FROM projects').get()!.timeline_date, '2024-07-04');
    await metadata.down(args as never);
    await migration.down(args as never);
    assert.deepEqual(db.prepare('SELECT * FROM about_locales').all(), before);
    assert.equal(db.prepare("SELECT count(*) n FROM sqlite_master WHERE type='table' AND name IN ('projects','technologies','repository_suggestions')").get()!.n, 0);
  } finally { db.close(); }
});


test('experience relationship migration preserves projects and reverses only its fields', async () => {
  const db = new DatabaseSync(':memory:');
  const dialect = new SQLiteSyncDialect();
  const args = { db: {
    run: (query: Parameters<typeof dialect.sqlToQuery>[0]) => db.exec(dialect.sqlToQuery(query).sql),
    all: (query: Parameters<typeof dialect.sqlToQuery>[0]) => db.prepare(dialect.sqlToQuery(query).sql).all(),
  } };
  try {
    for (const migration of migrations.slice(0, -1)) await migration.up(args as never);
    db.exec("INSERT INTO projects (id,title,slug,_status) VALUES (1,'Example','example','published'); INSERT INTO _projects_v (id,parent_id,version_title,version_slug,version__status) VALUES (1,1,'Private draft','example','draft');");
    const before = db.prepare('SELECT * FROM projects').all();
    const drafts = db.prepare('SELECT * FROM _projects_v').all();
    await migrations.at(-1)!.up(args as never);
    db.exec("UPDATE projects SET experience_branch = 'education/master'; UPDATE _projects_v SET version_experience_branch = 'education/bachelor';");
    assert.equal(db.prepare('SELECT experience_branch FROM projects').get()!.experience_branch, 'education/master');
    await migrations.at(-1)!.down(args as never);
    assert.deepEqual(db.prepare('SELECT * FROM projects').all(), before);
    assert.deepEqual(db.prepare('SELECT * FROM _projects_v').all(), drafts);
  } finally { db.close(); }
});
