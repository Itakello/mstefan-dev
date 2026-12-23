import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { createServer } from 'node:net';

let base = '', directory = '', cookie = '', log = '';
let server: ChildProcess | undefined;
async function request(route: string, method = 'GET', data?: unknown) {
  return fetch(`${base}${route}`, { method, headers: { Cookie: cookie, ...(data ? { 'Content-Type': 'application/json' } : {}) },
    ...(data ? { body: JSON.stringify(data) } : {}), signal: AbortSignal.timeout(15000) });
}
async function mutate(route: string, data: unknown, method = 'POST') {
  const response = await request(route, method, data);
  assert.ok(response.ok, `Mutation ${route}: ${response.status} ${await response.clone().text()}`);
  return response.json();
}
async function content(locale = 'en') {
  const response = await request(`/${locale}/projects`);
  return { status: response.status, text: await response.text() };
}
before(async () => {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>(resolve => probe.close(() => resolve()));
  base = `http://127.0.0.1:${port}`;
  directory = await mkdtemp(path.join(tmpdir(), 'payload-publication-'));
  await writeFile(path.join(directory, 'icons.json'), JSON.stringify({ mode: 'ok', requests: 0 }));
  const env = { ...process.env, NODE_ENV: 'production', PAYLOAD_DATA_DIR: directory,
    PAYLOAD_SECRET: 'publication-integration-secret-disposable-000000000000', SITE_DEPLOYMENT: 'public',
    NEXT_TELEMETRY_DISABLED: '1', GITHUB_TOKEN: '', VERCEL: '', VERCEL_ENV: '',
    NODE_OPTIONS: `--import=${path.resolve('tests/cms/offline-fetch.mjs')}`,
    VISUAL_ICON_FIXTURE_STATE: path.join(directory, 'icons.json') };
  const migration = spawnSync(process.execPath, ['node_modules/payload/bin.js', 'migrate'], { env, encoding: 'utf8' });
  assert.equal(migration.status, 0, migration.stderr);
  server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const stream of [server.stdout, server.stderr]) stream?.on('data', chunk => { log = (log + chunk).slice(-12000); });
  for (let attempt = 0; attempt < 120; attempt++) {
    if (server.exitCode !== null) throw new Error(log);
    try { if ((await request('/api/users/init')).ok) break; } catch {}
    if (attempt === 119) throw new Error(`Startup failed ${log}`);
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  const registered = await request('/api/users/first-register', 'POST', { email: 'publication@example.invalid', password: 'disposable-publication-password-00000000' });
  assert.equal(registered.status, 200, await registered.clone().text());
  cookie = registered.headers.get('set-cookie')!.split(';')[0];
}, { timeout: 90000 });
after(async () => {
  if (server && server.exitCode === null) { const stopped = once(server, 'exit'); server.kill(); await stopped; }
  if (directory) await rm(directory, { recursive: true, force: true });
});

test('Payload publishes bilingual projects while keeping drafts private and applying withdrawals', { timeout: 90000 }, async () => {
  const form = new FormData();
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6ks8AAAAASUVORK5CYII=', 'base64');
  form.set('file', new Blob([png], { type: 'image/png' }), 'gallery.png');
  form.set('_payload', '{}');
  const upload = await fetch(base + '/api/media', { method: 'POST', headers: { Cookie: cookie }, body: form });
  assert.equal(upload.status, 201);
  const gallery = (await upload.json()).doc.url;
  const anonymousImage = () => fetch(new URL(gallery, base));
  assert.equal((await request(gallery)).status, 200);
  const tech = (await mutate('/api/technologies', { name: 'Python', slug: 'python', category: 'Languages & Markup', iconKey: 'simple-icons:python', _status: 'published' })).doc;
  const project = (await mutate('/api/projects?locale=en&draft=true', { title: 'Publication fixture', slug: 'publication-fixture', type: 'Research', summary: 'English published narrative',
    previewImages: [{ url: gallery, label: 'Experiment' }],
    technologies: [{ technology: tech.id, importance: 'primary' }] })).doc;
  await mutate(`/api/projects/${project.id}?locale=it&draft=true`, { summary: 'Racconto italiano pubblicato', previewImages: [{ id: project.previewImages[0].id, url: gallery, label: 'Esperimento' }] }, 'PATCH');
  assert.ok(!(await content()).text.includes('English published narrative'));
  assert.ok([401, 403, 404].includes((await anonymousImage()).status));
  const publishUrl = `/api/projects/${project.id}?locale=en&publishSpecificLocale=en`;
  for (const year of [undefined, '24', '202x']) {
    const rejected = await request(publishUrl, 'PATCH', { _status: 'published', year });
    assert.equal(rejected.status, 400);
    assert.match(await rejected.text(), /four-digit year/);
  }
  await mutate(publishUrl, { _status: 'published', year: '2024' }, 'PATCH');
  await mutate(`/api/projects/${project.id}?locale=it&publishSpecificLocale=it`, { _status: 'published' }, 'PATCH');
  let page = await content();
  assert.equal(page.status, 200, log);
  assert.ok(page.text.includes('English published narrative'));
  assert.equal((await anonymousImage()).status, 200);
  assert.ok((await content('it')).text.includes('Racconto italiano pubblicato'));
  await mutate(`/api/projects/${project.id}?locale=en&draft=true`, { summary: 'SECRET DRAFT NARRATIVE' }, 'PATCH');
  page = await content();
  assert.ok(page.text.includes('English published narrative'));
  assert.ok(!page.text.includes('SECRET DRAFT NARRATIVE'));
  const anonymous = await fetch(`${base}/api/projects`);
  assert.equal(anonymous.status, 403);
  await mutate(`/api/projects/${project.id}?locale=en&publishSpecificLocale=en`, { _status: 'draft' }, 'PATCH');
  await mutate(`/api/projects/${project.id}?locale=it&publishSpecificLocale=it`, { _status: 'draft' }, 'PATCH');
  assert.ok(!(await content()).text.includes('English published narrative'));
  assert.ok([401, 403, 404].includes((await anonymousImage()).status));
});

test('technology icons reject invalid input and unpublished relationships cannot leak incomplete pages', { timeout: 90000 }, async () => {
  const invalidIcon = await request('/api/technologies', 'POST', { name: 'Invalid icon', slug: 'invalid-icon', category: 'Libraries', iconKey: 'not-an-icon', _status: 'published' });
  assert.equal(invalidIcon.status, 400);
  const technology = (await mutate('/api/technologies?draft=true', { name: 'Private library', slug: 'private-library', category: 'Libraries', iconKey: 'simple-icons:python' })).doc;
  const created = (await mutate('/api/projects?locale=en&draft=true', { title: 'Unresolved stack fixture', slug: 'unresolved-stack', year: '2024', summary: 'Never show incomplete English copy', previewImages: [{ url: '/work-previews/llm-experiment.png', label: 'Experiment' }], technologies: [{ technology: technology.id, importance: 'primary' }] })).doc;
  await mutate(`/api/projects/${created.id}?locale=it&draft=true`, { summary: 'Descrizione incompleta', previewImages: [{ id: created.previewImages[0].id, url: '/work-previews/llm-experiment.png', label: 'Esperimento' }] }, 'PATCH');
  const publish = await request(`/api/projects/${created.id}?locale=en&publishSpecificLocale=en`, 'PATCH', { _status: 'published' });
  if (publish.ok) {
    assert.equal((await content()).status, 500, 'Unpublished linked technologies must fail closed');
    await mutate(`/api/projects/${created.id}?locale=en&publishSpecificLocale=en`, { _status: 'draft' }, 'PATCH');
  } else {
    assert.ok([400, 422].includes(publish.status), `Unexpected publication rejection ${publish.status}`);
  }
  const recovered = await content();
  assert.equal(recovered.status, 200, log);
  assert.ok(!recovered.text.includes('Never show incomplete English copy'));
});
