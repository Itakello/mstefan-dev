import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { request as httpRequest } from 'node:http';
import { chromium, expect } from '@playwright/test';
import { iconFixtureResponse } from '../../e2e/offline-review';
import { fixVisualDate, stablePage } from '../../e2e/visual-ready';

const port = Number(process.env.CMS_TEST_PORT || 3000);
const base = `http://127.0.0.1:${port}`;
const password = randomBytes(24).toString('base64url');
const email = 'cms-integration@example.invalid';
let dataDir: string;
let server: ChildProcess | undefined;
let serverLog = '';
let cookie = '';
let environment: NodeJS.ProcessEnv;

function publicRequest(url: string, headers: Record<string, string>, method: 'GET' | 'HEAD' = 'GET') {
  // Raw HTTP preserves the Host override; newer fetch implementations discard it.
  return new Promise<Response>((resolve, reject) => {
    const req = httpRequest(new URL(url, base), { headers, method, timeout: 5000 }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve(new Response(Buffer.concat(chunks), {
        status: res.statusCode, headers: { 'cache-control': res.headers['cache-control'] ?? '', 'content-type': res.headers['content-type'] ?? '' },
      })));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('Public request timed out')));
    req.end();
  });
}

function syntheticPDF() {
  const stream = 'BT /F1 18 Tf 40 100 Td (Synthetic career PDF) Tj ET';
  const secondStream = 'BT /F1 18 Tf 40 100 Td (PDF page two) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 2 /Kids [3 0 R 6 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 7 0 R >>',
    `<< /Length ${Buffer.byteLength(secondStream)} >>\nstream\n${secondStream}\nendstream`,
  ];
  let source = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(source));
    source += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const startxref = Buffer.byteLength(source);
  source += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) source += `${String(offset).padStart(10, '0')} 00000 n \n`;
  source += `trailer\n<< /Root 1 0 R /Size ${objects.length + 1} >>\nstartxref\n${startxref}\n%%EOF\n`;
  return Buffer.from(source);
}

async function request(url: string, data?: unknown, authenticated = false) {
  return fetch(`${base}${url}`, {
    signal: AbortSignal.timeout(5000),
    method: data === undefined ? 'GET' : 'POST',
    headers: { ...(data === undefined ? {} : { 'Content-Type': 'application/json' }), ...(authenticated ? { Cookie: cookie } : {}) },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  });
}
async function update(slug: string, locale: string, data: unknown, query = '') {
  const response = await request(`/api/globals/${slug}?locale=${locale}${query}`, data, true);
  assert.equal(response.status, 200, `Update failed for ${slug}/${locale}`);
  return response.json();
}
async function publicCopy(locale: string, copy: string, absent?: string) {
  const response = await request(`/${locale}/about`);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.ok(html.includes(copy), `Missing published copy ${copy}`);
  if (absent) assert.ok(!html.includes(absent), 'A draft appeared in public HTML');
}
async function stop() {
  if (server && server.exitCode === null) {
    const exited = once(server, 'exit');
    server.kill('SIGTERM');
    const forceStop = setTimeout(() => server?.kill('SIGKILL'), 5000);
    await exited;
    clearTimeout(forceStop);
  }
  server = undefined;
}
async function start() {
  serverLog = '';
  server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
    env: environment, stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout?.on('data', (data) => { serverLog = (serverLog + data.toString()).slice(-8000); });
  server.stderr?.on('data', (data) => { serverLog = (serverLog + data.toString()).slice(-8000); });
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error(`Production server exited: ${serverLog}`);
    let response: Response | undefined;
    try { response = await request('/en/about'); } catch {}
    if (response?.ok) return;
    if (response?.status === 500) throw new Error(`Production route failed: ${serverLog}`);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Production startup timed out: ${serverLog}`);
}

before(async () => {
  const probe = createServer();
  probe.listen(port, '127.0.0.1');
  await once(probe, 'listening');
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  dataDir = await mkdtemp(path.join(tmpdir(), 'payload-http-test-'));
  await writeFile(path.join(dataDir, 'icon-state'), JSON.stringify({ mode: 'ok', requests: 0 }));
  environment = {
    ...process.env, NODE_ENV: 'production', PAYLOAD_DATA_DIR: dataDir,
    PAYLOAD_SECRET: randomBytes(32).toString('hex'), NEXT_TELEMETRY_DISABLED: '1',
    GITHUB_TOKEN: '', VERCEL: '', VERCEL_ENV: '', SITE_DEPLOYMENT: 'public',
    NODE_OPTIONS: `--import=${path.resolve('tests/cms/offline-fetch.mjs')}`,
    VISUAL_PAYLOAD_FIXTURE_STATE: path.join(dataDir, 'payload-state'),
    VISUAL_ICON_FIXTURE_STATE: path.join(dataDir, 'icon-state'),
  };
  const migration = spawnSync(process.execPath, ['node_modules/payload/bin.js', 'migrate'], { env: environment, encoding: 'utf8' });
  assert.equal(migration.status, 0, migration.stderr);
  const seed = spawnSync(process.execPath, ['--import', 'tsx', 'tests/cms/seed-visual-portfolio.mts', 'multiple'], { env: environment, encoding: 'utf8' });
  assert.equal(seed.status, 0, seed.stderr || seed.stdout);
  await start();
  const registered = await request('/api/users/first-register', { email, password });
  assert.equal(registered.status, 200);
  cookie = registered.headers.get('set-cookie')!.split(';')[0];
}, { timeout: 90_000 });
after(async () => { await stop(); if (dataDir) await rm(dataDir, { recursive: true, force: true }); });

test('Experience region labels ignore persisted CMS titles in both locales', async () => {
  for (const [locale, title, label] of [['en', 'About', 'Experience'], ['it', 'Profilo', 'Esperienza']]) {
    await update('about', locale, { title, _status: 'published' }, `&publishSpecificLocale=${locale}`);
    const html = await (await request(`/${locale}/about`)).text();
    assert.match(html, new RegExp(`id="career-story"[^>]*aria-label="${label}"`));
    const stored = await (await request(`/api/globals/about?locale=${locale}&draft=false`, undefined, true)).json();
    assert.equal(stored.title, title, 'Canonical interface labels must preserve stored CMS titles');
  }
});

test('production drafts, active-locale UI publishing, media privacy, and restart persistence', { timeout: 120_000 }, async () => {
  for (const locale of ['en', 'it']) {
    await update('about', locale, { firstParagraph: `${locale}-published`, _status: 'published' }, `&publishSpecificLocale=${locale}`);
  }
  await update('about', 'it', { firstParagraph: 'it-private-draft' }, '&draft=true');
  await update('about', 'en', { firstParagraph: 'en-private-draft' }, '&draft=true');
  await publicCopy('en', 'en-published', 'en-private-draft');
  await publicCopy('it', 'it-published', 'it-private-draft');
  for (const url of ['/en/about?preview=1', '/it/about?preview=1', '/en?preview=1', '/api/globals/about?draft=true', '/api/globals/about/versions', '/api/globals/career?draft=true', '/api/globals/career/versions', '/api/users']) {
    const response = await request(url);
    assert.ok([401, 403, 404].includes(response.status), `Anonymous access succeeded: ${url} (${response.status})`);
  }
  const preview = await request('/en/about?preview=1', undefined, true);
  assert.equal(preview.status, 200);
  assert.ok((await preview.text()).includes('en-private-draft'));
  const publicHeaders = { Host: 'mstefan.dev', Cookie: cookie, 'X-Forwarded-Host': 'localhost:3000' };
  for (const url of ['/admin', '/admin/login', '/admin/login.json', '/%61dmin', '/api/users', '/api/users/first-register', '/api/globals/about?draft=true', '/api/globals/career?draft=true', '/api/graphql', '/en/about?preview=1']) {
    const result = await publicRequest(url, publicHeaders);
    assert.equal(result.status, 404, `Public CMS boundary failed: ${url}`);
  }
  const publicPage = await publicRequest('/en/about', publicHeaders);
  assert.equal(publicPage.status, 200);
  assert.ok(!(await publicPage.text()).includes('en-private-draft'));
  assert.equal((await publicRequest('/admin', { Host: 'localhost:3000', Cookie: cookie, 'X-Real-IP': '127.0.0.1' })).status, 404, 'Proxy requests with spoofed loopback Host must remain public');
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext();
    await context.addCookies([{ name: cookie.split('=')[0], value: cookie.slice(cookie.indexOf('=') + 1), url: base }]);
    const page = await context.newPage();
    await page.goto(`${base}/admin/globals/about?locale=en`);
    await expect(page.locator('#field-firstParagraph')).toHaveValue('en-private-draft');
    await page.locator('#field-firstParagraph').fill('en-published-from-ui');
    const published = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().includes('/api/globals/about') && response.url().includes('publishSpecificLocale=en'));
    await page.getByRole('button', { name: /publish/i }).first().click();
    assert.equal((await published).status(), 200);
    await publicCopy('en', 'en-published-from-ui', 'en-private-draft');
    await publicCopy('it', 'it-published', 'it-private-draft');
    const draft = await request('/api/globals/about?locale=it&draft=true', undefined, true);
    assert.equal((await draft.json()).firstParagraph, 'it-private-draft');
    await context.close();
  } finally { await browser.close(); }

  const form = new FormData();
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6ks8AAAAASUVORK5CYII=', 'base64');
  form.set('file', new Blob([bytes], { type: 'image/png' }), 'private-draft.png');
  form.set('_payload', '{}');
  const upload = await fetch(`${base}/api/media`, { method: 'POST', headers: { Cookie: cookie }, body: form });
  assert.equal(upload.status, 201);
  const media = (await upload.json()).doc;
  await update('about', 'en', { photo: media.id }, '&draft=true');
  for (const url of [`/api/media/${media.id}`, media.url]) {
    const result = await fetch(new URL(url, base));
    assert.ok([401, 403, 404].includes(result.status), `Draft image exposed through ${url}`);
  }
  const authenticatedFile = await fetch(new URL(media.url, base), { headers: { Cookie: cookie } });
  assert.equal(authenticatedFile.status, 200);
  const publicHostDraftFile = await publicRequest(media.url, publicHeaders);
  assert.ok([401, 403, 404].includes(publicHostDraftFile.status), 'Public media accepted private CMS authentication');
  await update('about', 'en', { photo: media.id, _status: 'published' }, '&publishSpecificLocale=en');
  const publicFile = await fetch(new URL(media.url, base));
  assert.equal(publicFile.status, 200);
  assert.deepEqual(Buffer.from(await publicFile.arrayBuffer()), bytes);
  const publicHostFile = await publicRequest(media.url, publicHeaders);
  assert.equal(publicHostFile.status, 200);
  assert.equal(publicHostFile.headers.get('cache-control'), 'public, max-age=86400', 'Public CMS files are cached for at most a day');
  assert.deepEqual(Buffer.from(await publicHostFile.arrayBuffer()), bytes);
  const optimizedURL = `${base}/_next/image?url=${encodeURIComponent(media.url)}&w=640&q=75`;
  assert.equal((await publicRequest(optimizedURL, publicHeaders)).status, 404, 'CMS media must not enter the image optimizer cache');
  await stop();
  await start();
  await publicCopy('en', 'en-published-from-ui');
  await publicCopy('it', 'it-published', 'it-private-draft');
  const login = await request('/api/users/login', { email, password });
  assert.equal(login.status, 200);
  cookie = login.headers.get('set-cookie')!.split(';')[0];
  const persistedDraft = await request('/api/globals/about?locale=it&draft=true', undefined, true);
  assert.equal((await persistedDraft.json()).firstParagraph, 'it-private-draft');
  const persistedFile = await fetch(new URL(media.url, base));
  assert.deepEqual(Buffer.from(await persistedFile.arrayBuffer()), bytes);
  await update('about', 'en', { photo: null, _status: 'published' }, '&publishSpecificLocale=en');
  const removedFile = await fetch(new URL(media.url, base));
  assert.ok([401, 403, 404].includes(removedFile.status), 'Removed published image remained public');
  assert.equal((await publicRequest(optimizedURL, publicHeaders)).status, 404);
  const privateFile = await fetch(new URL(media.url, base), { headers: { Cookie: cookie } });
  assert.equal(privateFile.status, 200);
  const invalidDocument = new FormData();
  invalidDocument.set('file', new Blob([bytes], { type: 'image/png' }), 'not-a-pdf.png');
  invalidDocument.set('_payload', '{}');
  const rejectedImage = await fetch(`${base}/api/documents`, { method: 'POST', headers: { Cookie: cookie }, body: invalidDocument });
  assert.ok([400, 415].includes(rejectedImage.status), `Documents accepted an image upload (${rejectedImage.status})`);
  const pdfBytes = syntheticPDF();
  const documentForm = new FormData();
  documentForm.set('file', new Blob([pdfBytes], { type: 'application/pdf' }), 'synthetic-career.pdf');
  documentForm.set('_payload', '{}');
  const documentUpload = await fetch(`${base}/api/documents`, { method: 'POST', headers: { Cookie: cookie }, body: documentForm });
  assert.equal(documentUpload.status, 201);
  const document = (await documentUpload.json()).doc;
  assert.equal(document.mimeType, 'application/pdf');
  assert.ok([401, 403, 404].includes((await fetch(new URL(document.url, base))).status), 'Unreferenced PDF became public');
  assert.ok([401, 403, 404].includes((await publicRequest(document.url, publicHeaders)).status), 'Public host accepted private PDF authentication');
  const careerBeforeDocument = await (await request('/api/globals/career?locale=en&draft=false', undefined, true)).json();
  const withDocument = [{ branchName: 'work/amazon', documents: [{ title: 'Synthetic career PDF', file: document.id }] }];
  await update('career', 'en', { assets: withDocument }, '&draft=true');
  assert.ok([401, 403, 404].includes((await fetch(new URL(document.url, base))).status), 'Draft-only PDF became public');
  await update('career', 'en', { assets: withDocument, _status: 'published' }, '&publishSpecificLocale=en');
  const publishedDocument = await fetch(new URL(document.url, base));
  assert.equal(publishedDocument.status, 200);
  assert.match(publishedDocument.headers.get('content-type') ?? '', /^application\/pdf/);
  assert.deepEqual(Buffer.from(await publishedDocument.arrayBuffer()), pdfBytes);
  const publicPDF = await publicRequest(document.url, publicHeaders);
  assert.equal(publicPDF.status, 200);
  assert.equal(publicPDF.headers.get('cache-control'), 'public, max-age=86400');
  assert.deepEqual(Buffer.from(await publicPDF.arrayBuffer()), pdfBytes);
  const publicPDFHead = await publicRequest(document.url, publicHeaders, 'HEAD');
  const localPDFHead = await fetch(new URL(document.url, base), { method: 'HEAD' });
  assert.equal(publicPDFHead.status, localPDFHead.status, 'Public proxy must pass document HEAD through like loopback');
  assert.equal((await publicRequest(`/api/documents/${document.id}`, publicHeaders)).status, 404, 'Public document API must remain private');
  await update('career', 'en', { assets: careerBeforeDocument.assets, _status: 'published' }, '&publishSpecificLocale=en');
  const removedPDF = await publicRequest(document.url, publicHeaders);
  assert.ok([401, 403, 404].includes(removedPDF.status), 'Removed PDF remained public');
  assert.doesNotMatch(removedPDF.headers.get('cache-control') ?? '', /public/, 'Denied file responses must not be cached');
  assert.equal((await fetch(new URL(document.url, base), { headers: { Cookie: cookie } })).status, 200);
  const secondRegistration = await request('/api/users/first-register', { email: 'another@example.invalid', password });
  assert.notEqual(secondRegistration.status, 200);
  await stop();
  environment.SITE_DEPLOYMENT = 'private';
  await start();
  const loginAgain = await request('/api/users/login', { email, password });
  assert.equal(loginAgain.status, 200);
  cookie = loginAgain.headers.get('set-cookie')!.split(';')[0];
});


test('career admin live preview keeps About text intact and locale drafts private', { timeout: 90_000 }, async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext();
    await context.addCookies([{ name: cookie.split('=')[0], value: cookie.slice(cookie.indexOf('=') + 1), url: base }]);
    const page = await context.newPage();
    await page.goto(`${base}/admin/globals/career?locale=en`);
    await expect(page.locator('#field-jobs__0__company')).toHaveValue('Amazon');
    await expect(page.locator('#field-jobs__0__branchName')).toHaveValue('work/amazon');
    await expect(page.locator('#field-jobs__0__role')).toHaveValue('Software Development Engineer I');
    await page.evaluate(() => {
      window.addEventListener('message', (event) => {
        const frame = document.querySelector('iframe');
        if (!frame || event.origin !== location.origin || event.source !== frame.contentWindow) return;
        if (event.data?.type !== 'payload-live-preview' || event.data.ready !== true) return;
        frame.dataset.previewReady = 'true';
      });
    });
    await page.getByRole('button', { name: /live preview/i }).click();
    const iframe = page.locator('iframe');
    await expect(iframe).toHaveAttribute('src', /previewSource=career/);
    const preview = page.frameLocator('iframe');
    await expect(preview.locator('#career-story')).toHaveAttribute('aria-label', 'Experience');
    await expect(preview.locator('#career-story h2')).toHaveText('Software Engineer');
    await expect(iframe).toHaveAttribute('data-preview-ready', 'true');
    const previewJob = preview.getByRole('region', { name: 'Career', exact: true }).locator('button[data-career-job="work/amazon"]');
    await previewJob.click();
    await expect(previewJob).toHaveAttribute('aria-pressed', 'true');
    await expect(preview.locator('#career-story h2')).toHaveText('Software Development Engineer I');
    await page.locator('#field-jobs__0__summary').fill('Unsaved career live preview');
    await expect(preview.getByText('Unsaved career live preview', { exact: true })).toBeVisible();
    await expect(preview.locator('#career-story h2')).toHaveText('Software Development Engineer I');
    const publicPage = await request('/en/about');
    assert.ok(!(await publicPage.text()).includes('Unsaved career live preview'));
    const saveDraft = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().includes('/api/globals/career') && response.url().includes('draft=true'));
    await page.getByRole('button', { name: /save draft/i }).click();
    assert.equal((await saveDraft).status(), 200);
    const englishDraft = await request('/api/globals/career?locale=en&draft=true', undefined, true);
    const career = await (await request('/api/globals/career?locale=it&draft=true', undefined, true)).json();
    assert.equal((await englishDraft.json()).jobs[0].summary, 'Unsaved career live preview');
    await update('career', 'it', { jobs: career.jobs.map((job: { company: string; role: string; summary: string }) => ({ ...job, company: 'Amazon', role: 'Software Development Engineer I', summary: 'Sintesi privata italiana' })) }, '&draft=true');
    const publish = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().includes('/api/globals/career') && response.url().includes('publishSpecificLocale=en'));
    await page.getByRole('button', { name: /publish/i }).first().click();
    assert.equal((await publish).status(), 200);
    const publishedPage = await request('/en/about');
    assert.ok((await publishedPage.text()).includes('Unsaved career live preview'));
    const italianPage = await request('/it/about');
    const italianHTML = await italianPage.text();
    assert.ok(!italianHTML.includes('Sintesi privata italiana'));
    assert.ok(!italianHTML.includes('Unsaved career live preview'));
    const italianDraft = await request('/api/globals/career?locale=it&draft=true', undefined, true);
    assert.equal((await italianDraft.json()).jobs[0].summary, 'Sintesi privata italiana');
    for (const url of ['/en/about?preview=1&previewSource=career', '/en?preview=1&previewSource=career']) {
      const anonymous = await request(url);
      assert.ok([401, 403, 404].includes(anonymous.status), `Anonymous career preview succeeded: ${url}`);
    }
    await update('career', 'en', { _status: 'published', jobs: [
      { branchName: 'education/test-university', company: 'Test University with a deliberately long organization name', role: 'Qualification with a long title to exercise wrapping on small screens', summary: 'Education fixture details', color: '#1267ab' },
      { branchName: 'work/amazon', company: 'Amazon', role: 'Software Development Engineer I', summary: 'Amazon fixture details', color: '#c77835' },
    ] }, '&publishSpecificLocale=en');
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto(`${base}/en/about?preview=1&previewSource=career`);
    const graph = page.getByRole('region', { name: 'Career', exact: true });
    await expect(graph.locator('button[data-career-job]')).toHaveCount(2);
    await expect(graph.locator('button[data-career-main-row]')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => page.evaluate(() => document.querySelector('#career-story')!.getBoundingClientRect().bottom <= document.querySelector('#career')!.getBoundingClientRect().top + 1)).toBe(true);
    await graph.locator('button[data-career-job]').first().click();
    await expect(page.getByText('Education fixture details', { exact: true })).toBeVisible();
    await expect(graph.locator('button[data-career-job]').first()).toHaveAttribute('aria-pressed', 'true');
    const amazon = graph.locator('button[data-career-job="work/amazon"]');
    await amazon.click();
    await expect(amazon).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText('Amazon fixture details', { exact: true })).toBeVisible();
    await expect(page.getByText('Education fixture details', { exact: true })).toHaveCount(0);
    await expect(graph.locator('svg[role="group"]')).toBeHidden();
    const phoneGraph = graph.locator('[data-career-graph="phone"]');
    await expect(phoneGraph).toBeVisible();
    assert.ok((await phoneGraph.boundingBox())!.width >= 40, 'The phone graph stays open at a readable width');
    const phoneBranch = phoneGraph.locator('[data-career-branch]').filter({ has: page.locator('[data-career-head]') });
    await graph.locator('button[data-career-job]').first().click();
    await expect(page.getByText('Education fixture details', { exact: true })).toBeVisible();
    await expect(phoneBranch).toHaveCount(2);
    await expect.poll(() => graph.evaluate(element => [...element.querySelectorAll('*')].every(node => {
      const style = getComputedStyle(node);
      return !/auto|scroll/.test(style.overflowY) || node.scrollHeight <= node.clientHeight + 1;
    }))).toBe(true);
    await page.setViewportSize({ width: 1280, height: 800 });
    const branches = graph.locator('svg[role="group"] [data-career-branch]');
    await expect(branches).toHaveCount(2);
    const educationBranch = graph.locator('[data-career-branch][aria-label^="education/test-university:"]');
    const amazonBranch = graph.locator('[data-career-branch][aria-label^="work/amazon:"]');
    await page.mouse.move(0, 0);
    await expect(amazonBranch).toHaveAttribute('data-highlighted', 'false');
    await amazon.hover();
    await expect(amazonBranch).toHaveAttribute('data-highlighted', 'true');
    await page.mouse.move(0, 0);
    await expect(amazonBranch).toHaveAttribute('data-highlighted', 'false');
    await educationBranch.focus();
    await educationBranch.press('Enter');
    await expect(page.getByText('Education fixture details', { exact: true })).toBeVisible();
    await expect(graph.locator('button[data-career-job="education/test-university"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(educationBranch).toHaveAttribute('aria-pressed', 'true');
    await amazonBranch.focus();
    await amazonBranch.press('Space');
    await expect(page.getByText('Amazon fixture details', { exact: true })).toBeVisible();
    await expect(amazon).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#career-story').getByText('Dates not provided', { exact: true })).toBeVisible();
    await educationBranch.locator('[data-career-head]').click();
    await expect(page.getByText('Education fixture details', { exact: true })).toBeVisible();
    await expect(graph.locator('button[data-career-job="education/test-university"]')).toHaveCSS('outline-style', 'none');
    await amazonBranch.locator('[data-career-head]').click();
    await expect(page.getByText('Amazon fixture details', { exact: true })).toBeVisible();
    await expect(amazon).toHaveAttribute('aria-pressed', 'true');
    await expect(amazon).toHaveCSS('outline-style', 'none');
    const pathPoint = await educationBranch.locator('path').last().evaluate((element) => {
      const path = element as SVGPathElement;
      const point = path.getPointAtLength(path.getTotalLength() * 0.5);
      const screen = new DOMPoint(point.x, point.y).matrixTransform(path.getScreenCTM()!);
      return { x: screen.x, y: screen.y };
    });
    await page.mouse.click(pathPoint.x, pathPoint.y);
    await expect(page.getByText('Education fixture details', { exact: true })).toBeVisible();
    await expect(graph.locator('button[data-career-job="education/test-university"]')).toHaveAttribute('aria-pressed', 'true');

    await update('career', 'en', { _status: 'published', jobs: [
      { branchName: 'education/test-university', company: 'Test University', role: 'Qualification', startDate: '2014-01-01', endDate: '2023-01-01', summary: `Education dated fixture\n${'Long description fixture. '.repeat(120)}`, color: '#1267ab' },
      { branchName: 'work/amazon', company: 'Amazon', role: 'Software Development Engineer I', startDate: '2022-01-01', endDate: '2024-01-01', summary: 'Amazon dated fixture', color: '#c77835' },
      { branchName: 'work/undated-fixture', company: 'Undated fixture', role: 'Test role', summary: 'Undated fixture details', color: '#d568fc' },
    ] }, '&publishSpecificLocale=en');
    await page.reload();
    await page.setViewportSize({ width: 320, height: 800 });
    await expect(graph.locator('button[data-career-job]')).toHaveText([/Software Development Engineer I/, /Qualification/, /Test role/]);
    assert.ok(Number(await educationBranch.locator('[data-career-head]').getAttribute('cy')) > Number(await amazonBranch.locator('[data-career-head]').getAttribute('cy')), 'Later dates must appear above earlier dates despite title order');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Career page overflows at 320px');
    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      const rows = await graph.locator('button[data-career-job]').evaluateAll(elements => elements.map(row => row.getBoundingClientRect()));
      assert.ok(rows.slice(1).every((row, index) => row.top >= rows[index].bottom - 1), `Career labels must not overlap at ${width}px`);
    }
    await graph.locator('button[data-career-job="work/undated-fixture"]').click();
    await expect(page.getByText('Undated fixture details', { exact: true })).toBeVisible();
    await expect(graph.locator('button[data-career-job="work/undated-fixture"]').getByText('Undated fixture', { exact: true })).toBeVisible();
    await expect(page.locator('#career-story').getByText('Dates not provided', { exact: true })).toBeVisible();
    await page.setViewportSize({ width: 320, height: 800 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Career page overflows at 320px');
    await context.close();
  } finally { await browser.close(); }
});

test('nested career branches share junctions and synchronize graph and Experience selection', { timeout: 60_000 }, async () => {
  const form = new FormData();
  const photoBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6ks8AAAAASUVORK5CYII=', 'base64');
  form.set('file', new Blob([photoBytes], { type: 'image/png' }), 'synthetic-experience.png');
  form.set('_payload', JSON.stringify({ alt: 'Synthetic experience portrait' }));
  const upload = await fetch(`${base}/api/media?locale=en`, { method: 'POST', headers: { Cookie: cookie }, body: form });
  assert.equal(upload.status, 201);
  const photo = (await upload.json()).doc;
  assert.ok([401, 403, 404].includes((await fetch(new URL(photo.url, base))).status), 'Unpublished experience photo must be private');
  const hiddenForm = new FormData();
  hiddenForm.set('file', new Blob([photoBytes], { type: 'image/png' }), 'hidden-experience.png');
  hiddenForm.set('_payload', JSON.stringify({ alt: 'Hidden experience portrait' }));
  const hiddenUpload = await fetch(`${base}/api/media?locale=en`, { method: 'POST', headers: { Cookie: cookie }, body: hiddenForm });
  assert.equal(hiddenUpload.status, 201);
  const hiddenPhoto = (await hiddenUpload.json()).doc;
  const documentPhotoForm = new FormData();
  const landscapeBytes = await readFile('public/work-previews/job-application-workflow.webp');
  documentPhotoForm.set('file', new Blob([landscapeBytes], { type: 'image/webp' }), 'document-only-experience.webp');
  documentPhotoForm.set('_payload', JSON.stringify({ alt: 'Document-only experience photo' }));
  const documentPhotoUpload = await fetch(`${base}/api/media?locale=en`, { method: 'POST', headers: { Cookie: cookie }, body: documentPhotoForm });
  assert.equal(documentPhotoUpload.status, 201);
  const documentPhoto = (await documentPhotoUpload.json()).doc;
  assert.equal((await fetch(`${base}/api/media/${documentPhoto.id}?locale=it`, { method: 'PATCH', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ alt: 'Foto esperienza con documento' }) })).status, 200);
  assert.equal((await fetch(new URL(documentPhoto.url, base))).status, 403);
  const pdfBytes = syntheticPDF();
  const documentForm = new FormData();
  documentForm.set('file', new Blob([pdfBytes], { type: 'application/pdf' }), 'synthetic-project.pdf');
  documentForm.set('_payload', '{}');
  const documentUpload = await fetch(`${base}/api/documents`, { method: 'POST', headers: { Cookie: cookie }, body: documentForm });
  assert.equal(documentUpload.status, 201);
  const pdfFile = (await documentUpload.json()).doc;
  assert.ok([401, 403, 404].includes((await fetch(new URL(pdfFile.url, base))).status), 'Unpublished experience PDF must be private');
  const fixtures = [
    ['B', 'education/university', 1, 9, null, '#ffaa66'],
    ['C', 'work/independent', 1, 6, null, '#66dd88'],
    ['D', 'education/university/internship', 2, 4, 'education/university', '#ff55cc'],
    ['E', 'work/company', 3, 8, null, '#aa88ff'],
    ['F', 'work/company/project', 5, 8, 'work/company', '#55dddd'],
    ['G', 'work/parallel', 3, 8, null, '#ffbb55'],
    ['H', 'work/next', 6, 10, null, '#55bbff'],
    ['I', 'work/later', 9, 11, null, '#ffaa99'],
  ] as const;
  const jobs = fixtures.map(([company, branchName, start, end, parentBranchName, color]) => ({
    company, branchName, role: 'Synthetic test experience', parentBranchName, color,
    ...(['B', 'C', 'F'].includes(company) ? { summary: `Synthetic story for ${company}` } : {}),
    ...(company === 'F' ? { photo: photo.id, documents: [{ title: 'Synthetic project PDF', file: pdfFile.id }] } : company === 'E' ? { photo: hiddenPhoto.id } : {}),
    ...(company === 'H' ? { photo: documentPhoto.id, documents: [{ title: 'Synthetic document-only PDF', file: pdfFile.id }] } : {}),
    startDate: new Date(Date.UTC(2024, start, 1)).toISOString(), endDate: new Date(Date.UTC(2024, end, 1)).toISOString(),
  }));
  const assets = jobs.filter((job) => job.photo || job.documents).map(({ branchName, photo, documents }) => ({ branchName, photo, documents }));
  const localizedJobs = jobs.map(({ photo, documents, ...job }) => job);
  await update('career', 'en', { jobs: localizedJobs, assets, laneSpacing: 24 }, '&draft=true');
  assert.equal((await fetch(new URL(documentPhoto.url, base))).status, 403, 'Document-only draft photo must remain private');
  await update('career', 'en', { jobs: localizedJobs, assets, laneSpacing: 24, _status: 'published' }, '&publishSpecificLocale=en');
  await update('career', 'it', { jobs: localizedJobs, _status: 'published' }, '&publishSpecificLocale=it');
  assert.equal((await fetch(new URL(documentPhoto.url, base))).status, 200, 'Published document-only photo must be public');

  const publishedPhoto = await fetch(new URL(photo.url, base));
  assert.equal(publishedPhoto.status, 200);
  assert.deepEqual(Buffer.from(await publishedPhoto.arrayBuffer()), photoBytes);
  assert.ok([401, 403, 404].includes((await fetch(new URL(hiddenPhoto.url, base))).status), 'Photo without a published story must remain private');
  const publicAbout = await (await request('/en/about')).text();
  assert.ok(!publicAbout.includes('hidden-experience.png') && !publicAbout.includes('Hidden experience portrait'), 'Hidden photo metadata leaked into the public About page');
  const publishedDocument = await fetch(new URL(pdfFile.url, base));
  assert.equal(publishedDocument.status, 200);
  assert.deepEqual(Buffer.from(await publishedDocument.arrayBuffer()), pdfBytes);
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.context().addCookies([{ name: cookie.split('=')[0], value: cookie.slice(cookie.indexOf('=') + 1), url: base }]);
    await page.goto(`${base}/en/about?preview=1&previewSource=career#career`);
    const graph = page.getByRole('region', { name: 'Career', exact: true });
    const project = graph.locator('[data-career-branch][aria-label^="work/company/project:"]');
    const firstTitle = graph.locator('button[data-career-job]').first();
    const projectTitle = graph.locator('button[data-career-job="work/company/project"]');
    const careerBounds = () => graph.evaluate(element => { const box = element.getBoundingClientRect(); return { top: box.top + window.scrollY, height: box.height }; });
    const initialCareerBounds = await careerBounds();
    assert.ok(await graph.evaluate(element => document.querySelector('#career-story')!.getBoundingClientRect().left >= element.getBoundingClientRect().right), 'Desktop story should be beside the career graph');
    const centeredPhotoOffset = () => page.locator('#career-story').evaluate((story) => {
      const container = story.getBoundingClientRect();
      const photo = story.querySelector('figure')!.getBoundingClientRect();
      return Math.abs((container.left + container.right - photo.left - photo.right) / 2);
    });
    await expect(page.locator('#career-story')).toHaveAttribute('aria-label', 'Experience');
    await expect(page.locator('#career-story h2')).toHaveText('Software Engineer');
    await expect(page.locator('#career-story figure img')).toHaveAttribute('src', /\/profile-photo\.webp$/);
    await expect(page.getByRole('link', { name: /Read story/i })).toHaveCount(0);
    await expect(graph.locator('[data-career-label]')).toHaveCount(0);
    await projectTitle.hover();
    await expect(project).toHaveAttribute('data-highlighted', 'true');
    await expect(graph.locator('[data-career-main-row]')).toHaveAttribute('aria-pressed', 'true');
    let releasePhoto!: () => void;
    let releasePDF!: () => void;
    const photoGate = new Promise<void>(resolve => { releasePhoto = resolve; });
    const pdfGate = new Promise<void>(resolve => { releasePDF = resolve; });
    await page.route(`**${photo.url}`, async route => { await photoGate; await route.continue(); });
    await page.route(`**${pdfFile.url}`, async route => { await pdfGate; await route.continue(); });
    await projectTitle.click();
    await expect(page.locator('#career-story figure img')).toHaveAttribute('src', new URL(photo.url, base).href);
    await expect(page.locator('#career-story figure img')).toHaveAttribute('alt', 'Synthetic experience portrait');
    const pdfPreview = page.locator('#career-story [data-pdf-document]');
    await expect(pdfPreview.getByRole('heading', { name: 'Synthetic project PDF' })).toBeVisible();
    await expect(pdfPreview.getByRole('link', { name: 'Download PDF' }).first()).toHaveAttribute('href', new RegExp(pdfFile.url!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$'));
    const reader = pdfPreview.locator('[data-pdf-preview]');
    await expect(reader).toBeVisible();
    const figure = page.locator('#career-story figure');
    await expect(figure).toHaveAttribute('aria-busy', 'true');
    await expect(figure.getByRole('status')).toHaveText('Loading photo…');
    await expect(figure.locator('img')).toHaveAttribute('loading', 'eager');
    await expect(figure.locator('img')).toBeHidden();
    const photoBox = await figure.boundingBox();
    const stage = reader.locator('[data-document-stage]');
    await expect(stage).toHaveAttribute('aria-busy', 'true');
    await expect(reader.locator('canvas')).toBeHidden();
    await expect(reader.getByRole('button', { name: 'Zoom in' })).toBeDisabled();
    const stageBox = await stage.boundingBox();
    await page.screenshot({ path: '.artifacts/playwright/experience-media-loading.png', fullPage: true });
    assert.deepEqual(await stage.boundingBox(), stageBox, 'The pending PDF must retain its loading frame');
    releasePhoto();
    releasePDF();
    await expect(figure).toHaveAttribute('aria-busy', 'false');
    await expect(figure.locator('img')).toBeVisible();
    assert.deepEqual(await figure.boundingBox(), photoBox, 'Loading the photo must preserve its reserved dimensions');
    await expect(stage).toHaveAttribute('aria-busy', 'false');
    assert.equal((await stage.boundingBox())!.y, stageBox!.y, 'Loading the PDF must preserve the reader position');
    assert.ok((await stage.boundingBox())!.height < stageBox!.height, 'Short loaded pages must release unused loading space');
    await expect.poll(() => stage.evaluate(node => Math.abs(node.clientHeight - Math.min(parseFloat(getComputedStyle(node).maxHeight), node.querySelector('canvas')!.getBoundingClientRect().height)))).toBeLessThan(2);
    await expect(reader.getByRole('status', { name: /preview unavailable/i })).toHaveCount(0);
    await expect.poll(() => reader.locator('canvas').evaluate((canvas) => (canvas as HTMLCanvasElement).width)).toBeGreaterThan(0);
    await expect(reader.locator('[data-document-text]')).toContainText('Synthetic career PDF');
    assert.deepEqual(await careerBounds(), initialCareerBounds, 'Career must not move or resize when the story and PDF change');
    await page.screenshot({ path: '.artifacts/playwright/experience-media-desktop.png', fullPage: true });
    await reader.getByRole('button', { name: 'Next page' }).click();
    await expect(reader.locator('[data-document-text]')).toContainText('PDF page two');
    await reader.getByRole('button', { name: 'Previous page' }).click();
    await expect(reader.locator('[data-document-text]')).toContainText('Synthetic career PDF');
    await expect(reader.locator('[data-document-text]')).not.toContainText('page two');
    await reader.getByRole('button', { name: 'Zoom in' }).click();
    await expect(reader.getByText('125%')).toBeVisible();
    await graph.locator('button[data-career-job="work/next"]').click();
    await expect(page.locator('#career-story h2')).toHaveText('Synthetic test experience');
    await expect(page.locator('#career-story')).toHaveAttribute('aria-label', 'H');
    await expect(page.locator('#career-story figure img')).toHaveAttribute('src', new URL(documentPhoto.url, base).href);
    await expect(page.locator('#career-story figure img')).toHaveAttribute('alt', 'Document-only experience photo');
    const landscape = page.locator('#career-story figure img');
    await expect(landscape).toBeVisible();
    const landscapeBox = (await landscape.boundingBox())!;
    assert.ok(Math.abs(landscapeBox.width / landscapeBox.height - 1.6) < 0.01, 'Landscape photo must preserve its proportions');
    assert.ok(landscapeBox.width <= 512 && landscapeBox.height <= 384, 'Landscape photo must fit the shared size limits');
    await expect(page.locator('#career-story [data-pdf-document]')).toBeVisible();
    await expect(page.getByRole('link', { name: /View documents/i })).toHaveCount(0);
    await expect(page.getByRole('link', { name: /Read story/i })).toHaveCount(0);
    await projectTitle.click();
    await expect(page.locator('#career-story article header').getByText('F', { exact: true })).toBeVisible();

    await expect.poll(() => page.locator('#career-story figure img').evaluate((image) => (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0)).toBe(true);
    await page.setViewportSize({ width: 1440, height: 900 });
    assert.ok(await page.locator('#career-story').evaluate((story) => story.querySelector('figure')!.getBoundingClientRect().width < story.getBoundingClientRect().width));
    assert.ok(await page.locator('#career-story article').evaluate((article) => {
      const heading = article.querySelector('header')!.getBoundingClientRect();
      const photo = article.querySelector('figure')!.getBoundingClientRect();
      const summary = article.querySelector('p:last-child')!.getBoundingClientRect();
      return photo.top >= heading.bottom && summary.top >= photo.bottom;
    }), 'Experience photo should sit between role metadata and summary on desktop');
    await expect(project).toHaveAttribute('aria-pressed', 'true');
    await project.focus();
    await project.press('Enter');
    await expect(projectTitle).toBeFocused();
    const mainRow = graph.locator('[data-career-main-row]');
    const mainline = graph.locator('svg[role="group"] [data-career-main-branch]');
    await mainRow.click();
    await expect(page.locator('#career-story figure img')).toHaveAttribute('src', /\/profile-photo\.webp$/);
    await expect(page.locator('#career-story [data-pdf-document]')).toHaveCount(0);
    await expect(page.getByRole('link', { name: /Read story/i })).toHaveCount(0);
    assert.ok(await page.locator('#career-story article').evaluate((article) => {
      const text = article.getBoundingClientRect();
      const heading = article.querySelector('h2')!.getBoundingClientRect();
      const photo = article.querySelector('figure')!.getBoundingClientRect();
      const introduction = article.querySelector('figure + p')!.getBoundingClientRect();
      return photo.top >= heading.bottom && introduction.top >= photo.bottom
        && Math.abs(photo.left + photo.width / 2 - text.left - text.width / 2) < 1;
    }), 'Profile photo should be centered between the heading and introduction');
    await expect(page.locator('#career-story article :is(dialog, [data-media-download], [data-media-enlarge])')).toHaveCount(0);
    await expect(mainline).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#career-story').getByRole('heading', { level: 2 })).toHaveText('Software Engineer');
    await expect(page.locator('#career-story article > .career-tag svg[aria-hidden="true"]')).toHaveCount(1);
    await expect(mainRow).toContainText('master');
    await expect(mainline).toHaveAttribute('aria-label', 'master: Software Engineer · AI systems and automation');
    await projectTitle.click();
    await mainline.focus();
    await mainline.press('Enter');
    await expect(mainRow).toHaveAttribute('aria-pressed', 'true');
    await expect(mainRow).toBeFocused();
    await projectTitle.click();
    const before = await graph.locator('svg[role="group"] [data-career-head]').evaluateAll((points) => points.map((point) => Number(point.getAttribute('cy'))));
    const beforeX = await graph.locator('svg[role="group"] [data-career-head]').evaluateAll((points) => points.map((point) => Number(point.getAttribute('cx'))));
    const beforeWidth = Number(await graph.locator('svg[role="group"]').getAttribute('width'));
    await update('career', 'en', { laneSpacing: 18, _status: 'published' }, '&publishSpecificLocale=en');
    await page.reload();
    await expect.poll(async () => Number(await graph.locator('svg[role="group"]').getAttribute('width'))).toBeLessThan(beforeWidth);
    assert.deepEqual(await graph.locator('svg[role="group"] [data-career-head]').evaluateAll((points) => points.map((point) => Number(point.getAttribute('cy')))), before);
    assert.notDeepEqual(await graph.locator('svg[role="group"] [data-career-head]').evaluateAll((points) => points.map((point) => Number(point.getAttribute('cx')))), beforeX, 'Lane spacing must change graph positions');
    const branchB = graph.locator('[data-career-branch][aria-label^="education/university:"]');
    const branchC = graph.locator('[data-career-branch][aria-label^="work/independent:"]');
    await graph.locator('button[data-career-job="work/later"]').click();
    await branchB.locator('circle').first().scrollIntoViewIfNeeded();
    const sharedStart = await branchB.locator('circle').first().evaluate((circle) => {
      const box = circle.getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    });
    assert.equal(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-career-branch]')?.getAttribute('data-career-branch'), sharedStart), await branchB.getAttribute('data-career-branch'), 'Closest lane must own the shared junction hit area');
    await page.mouse.move(sharedStart.x, sharedStart.y);
    await expect(branchB).toHaveAttribute('data-highlighted', 'true');
    await expect(branchC).toHaveAttribute('data-highlighted', 'false');
    const junction = await branchB.locator('circle').first().evaluate((dot) => ({ x: dot.getAttribute('cx'), y: dot.getAttribute('cy') }));
    const baseDots = await graph.locator('svg[role="group"] [data-career-branch] circle[r="4.5"]').evaluateAll((dots, { x, y }) => dots.filter((dot) => dot.getAttribute('cx') === x && dot.getAttribute('cy') === y).map((dot) => dot.getAttribute('fill')), junction);
    assert.equal(baseDots.at(-1), '#79c991', 'Closest lane must paint the shared base dot');
    await graph.locator('button[data-career-job="education/university"]').click();
    await branchB.locator('circle').first().click();
    await expect(branchC).toHaveAttribute('aria-pressed', 'true');
    await branchB.locator('circle').first().click();
    await expect(branchB).toHaveAttribute('aria-pressed', 'true');
    const emptyStory = graph.locator('button[data-career-job="work/company"]');
    await emptyStory.click();
    await expect(emptyStory).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#career-story article header').getByText('E', { exact: true })).toBeVisible();
    await expect(page.locator('#career-story figure img')).toHaveAttribute('src', new URL(hiddenPhoto.url, base).href);
    assert.ok([401, 403, 404].includes((await fetch(new URL(hiddenPhoto.url, base))).status), 'Authenticated draft photo remains unavailable publicly');
    await expect(page.getByRole('link', { name: /Read story/i })).toHaveCount(0);
    await page.setViewportSize({ width: 320, height: 800 });
    await expect(graph.locator('[data-career-label]')).toHaveCount(0);
    await projectTitle.focus();
    await projectTitle.press('Enter');
    await expect(project).toHaveAttribute('aria-pressed', 'true');
    assert.ok((await centeredPhotoOffset()) < 2, 'Experience photo should be centered on mobile');
    await expect(page.getByRole('link', { name: /Read story/i })).toHaveCount(0);
    await expect(page.locator('#career-story [data-document-text]')).toContainText('Synthetic career PDF');
    await page.screenshot({ path: '.artifacts/playwright/experience-media-mobile.png', fullPage: true });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Career page overflows at 320px');
    await page.unroute(`**${photo.url}`);
    await page.unroute(`**${pdfFile.url}`);
    await page.route(`**${photo.url}`, route => route.abort());
    await page.route(`**${pdfFile.url}`, route => route.abort());
    await update('career', 'it', { jobs: localizedJobs, laneSpacing: 24, _status: 'published' }, '&publishSpecificLocale=it');
    await page.goto(`${base}/it/about?preview=1&previewSource=career`);
    const italianGraph = page.locator('#career');
    await italianGraph.locator('button[data-career-job="work/company/project"]').click();
    await expect(page.locator('#career-story figure').getByRole('status')).toHaveText('Foto non disponibile.');
    await expect(page.locator('#career-story figure img')).toBeHidden();
    await expect(reader.getByRole('status')).toContainText('Anteprima non disponibile.');
    await expect(reader.getByRole('link', { name: 'Scarica PDF' })).toBeVisible();
    await italianGraph.locator('[data-career-main-row]').click();
    await expect(page.locator('#career-story figure img')).toBeVisible();
    await page.unroute(`**${photo.url}`);
    await page.unroute(`**${pdfFile.url}`);
    let releaseItalianPhoto!: () => void;
    let releaseItalianPDF!: () => void;
    const italianPhotoGate = new Promise<void>(resolve => { releaseItalianPhoto = resolve; });
    const italianPDFGate = new Promise<void>(resolve => { releaseItalianPDF = resolve; });
    await page.route(`**${photo.url}`, async route => { await italianPhotoGate; await route.continue(); });
    await page.route(`**${pdfFile.url}`, async route => { await italianPDFGate; await route.continue(); });
    await italianGraph.locator('button[data-career-job="work/company/project"]').click();
    await expect(figure.getByRole('status')).toHaveText('Caricamento foto…');
    await expect(reader.getByRole('status')).toHaveText('Caricamento documento…');
    await expect(reader.getByRole('button', { name: 'Ingrandisci', exact: true })).toBeDisabled();
    const italianPhotoBox = await figure.boundingBox();
    const italianStageTop = await stage.evaluate(node => node.getBoundingClientRect().top + window.scrollY);
    releaseItalianPhoto();
    releaseItalianPDF();
    await expect(figure).toHaveAttribute('aria-busy', 'false');
    await expect(figure.locator('img')).toBeVisible();
    assert.deepEqual(await figure.boundingBox(), italianPhotoBox, 'Italian recovery preserves reserved photo dimensions');
    await expect(stage).toHaveAttribute('aria-busy', 'false');
    await expect(reader.locator('[data-document-text]')).toContainText('Synthetic career PDF');
    assert.equal(await stage.evaluate(node => node.getBoundingClientRect().top + window.scrollY), italianStageTop, 'Italian recovery preserves reader position in the document despite mobile scroll anchoring');
    await expect.poll(() => stage.evaluate(node => Math.abs(node.clientHeight - Math.min(parseFloat(getComputedStyle(node).maxHeight), node.querySelector('canvas')!.getBoundingClientRect().height)))).toBeLessThan(2);
    await expect(reader.getByRole('status')).toHaveCount(0);
    await expect(reader.locator('canvas')).toBeVisible();
    await stablePage(page);
    await page.screenshot({ path: '.artifacts/playwright/experience-media-italian-recovered.png', fullPage: true });
    for (const locale of ['en', 'it']) {
      await page.goto(`${base}/${locale}/about?preview=1&previewSource=career#career`);
      await page.locator('button[data-career-job="work/next"]').click();
      await expect(page.locator('#career-story figure img')).toHaveAttribute('src', new URL(documentPhoto.url, base).href);
      await expect(page.locator('#career-story figure img')).toHaveAttribute('alt', locale === 'en' ? 'Document-only experience photo' : 'Foto esperienza con documento');
      await mkdir('.artifacts/career-document-photo-shared', { recursive: true });
      await page.screenshot({ path: `.artifacts/career-document-photo-shared/${locale}-document-only-photo.png`, fullPage: true });
      const html = await (await request(`/${locale}/about`)).text();
      assert.ok(!html.includes('hidden-experience.png') && !html.includes('Hidden experience portrait'));
    }
    await update('career', 'en', { assets: assets.map((asset) => asset.branchName === 'work/next' ? { ...asset, documents: [] } : asset), _status: 'published' }, '&publishSpecificLocale=en');
    assert.equal((await fetch(new URL(documentPhoto.url, base))).status, 403, 'Removing the document revokes document-only photo access');
    assert.equal((await fetch(new URL(hiddenPhoto.url, base))).status, 403);
  } finally { await browser.close(); }
});

test('authenticated previews load only the active source draft', { timeout: 60_000 }, async () => {
  const slugs = ['home', 'about', 'career'] as const;
  const published = Object.fromEntries(await Promise.all(slugs.map(async (slug) => [slug, await (await request(`/api/globals/${slug}?locale=en&draft=false`, undefined, true)).json()])));
  const originals = Object.fromEntries(await Promise.all(slugs.map(async (slug) => [slug, await (await request(`/api/globals/${slug}?locale=en&draft=true`, undefined, true)).json()])));
  const titles = { home: 'Home source private title', about: 'About source private title' };
  const privateRole = 'Career source private role';
  const privateSummary = 'Career source private summary';
  const browser = await chromium.launch({ headless: true });
  try {
    await update('home', 'en', { title: titles.home }, '&draft=true');
    await update('about', 'en', { firstParagraph: titles.about }, '&draft=true');
    await update('career', 'en', { jobs: originals.career.jobs.map((job: { role: string; summary?: string | null }) => ({ ...job, role: privateRole, summary: privateSummary })) }, '&draft=true');
    const context = await browser.newContext();
    await context.addCookies([{ name: cookie.split('=')[0], value: cookie.slice(cookie.indexOf('=') + 1), url: base }]);
    const page = await context.newPage();
    for (const slug of ['home', 'about'] as const) {
      const expectPageTitle = async (title: string) => {
        if (slug === 'about') {
          await expect(page.locator('#career-story')).toHaveAttribute('aria-label', 'Experience');
          await expect(page.locator('#career-story')).toContainText(title);
          await expect(page.locator('#career-story h2')).toHaveText('Software Engineer');
        } else await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
      };
      const pathname = slug === 'home' ? '/en' : '/en/about';
      if (slug === 'about') {
        await page.goto(`${base}${pathname}?preview=1&previewSource=career`);
        await expectPageTitle(slug === 'about' ? published.about.firstParagraph : published.home.title);
        await expect(page.getByText(titles[slug], { exact: true })).toHaveCount(0);
        const careerPreview = page.getByRole('region', { name: 'Career', exact: true });
        await expect(careerPreview.locator('button[data-career-job]').first()).toContainText(privateRole);
        await careerPreview.locator('button[data-career-job]').first().click();
        await expect(page.getByText(privateSummary, { exact: true })).toBeVisible();
      } else {
        await page.goto(`${base}${pathname}?preview=1&previewSource=career`);
        await expect(page).toHaveURL(`${base}/en/about?preview=1&previewSource=career`);
      }
      await page.goto(`${base}${pathname}?preview=1`);
      await expectPageTitle(titles[slug]);
      const pagePreviewCareer = page.getByRole('region', { name: 'Career', exact: true });
      if (slug === 'about') {
        await expect(pagePreviewCareer.locator('button[data-career-job]').first()).toContainText(published.career.jobs[0].role);
      } else await expect(pagePreviewCareer).toHaveCount(0);
      await expect(pagePreviewCareer.getByText(privateRole, { exact: true })).toHaveCount(0);
      await expect(pagePreviewCareer.getByText(privateSummary, { exact: true })).toHaveCount(0);
      for (const query of ['?preview=1', '?preview=1&previewSource=career']) {
        const anonymous = await request(`${pathname}${query}`);
        assert.ok([401, 403, 404].includes(anonymous.status), `Anonymous preview succeeded: ${pathname}${query}`);
      }
      await page.goto(`${base}${pathname}`);
      await expectPageTitle(slug === 'about' ? published.about.firstParagraph : published.home.title);
      await expect(page.getByText(privateSummary, { exact: true })).toHaveCount(0);
    }
    await context.close();
  } finally { await browser.close(); }
});

test('degree results follow stories while other attachments retain previews', { timeout: 90_000 }, async () => {
  const pdfBytes = syntheticPDF();
  const form = new FormData();
  form.set('file', new Blob([pdfBytes], { type: 'application/pdf' }), 'master-grades.pdf');
  form.set('_payload', '{}');
  const upload = await fetch(`${base}/api/documents`, { method: 'POST', headers: { Cookie: cookie }, body: form });
  assert.equal(upload.status, 201);
  const file = (await upload.json()).doc;
  form.set('file', new Blob([pdfBytes], { type: 'application/pdf' }), 'bachelor-grades.pdf');
  const bachelorUpload = await fetch(`${base}/api/documents`, { method: 'POST', headers: { Cookie: cookie }, body: form });
  assert.equal(bachelorUpload.status, 201);
  const bachelorFile = (await bachelorUpload.json()).doc;
  const photoForm = new FormData();
  photoForm.set('file', new Blob([await readFile('public/profile-photo.jpg')], { type: 'image/jpeg' }), 'degree-document-only-photo.jpg');
  photoForm.set('_payload', JSON.stringify({ alt: 'Synthetic degree portrait' }));
  const photoUpload = await fetch(`${base}/api/media?locale=en`, { method: 'POST', headers: { Cookie: cookie }, body: photoForm });
  assert.equal(photoUpload.status, 201);
  const degreePhoto = (await photoUpload.json()).doc;
  assert.equal((await fetch(new URL(degreePhoto.url, base))).status, 403);
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.context().addCookies([{ name: cookie.split('=')[0], value: cookie.slice(cookie.indexOf('=') + 1), url: base }]);
    await fixVisualDate(page);
    for (const host of ['api.iconify.design', 'api.simplesvg.com', 'api.unisvg.com']) {
      await page.route(`https://${host}/**`, async route => {
        await route.fulfill({ json: await iconFixtureResponse(new URL(route.request().url())), headers: { 'access-control-allow-origin': '*' } });
      });
    }
    await mkdir('.artifacts/playwright/master-download', { recursive: true });
    for (const [locale, title, verb] of [['en', 'Master’s exam results', 'Download'], ['it', 'Risultati degli esami magistrali', 'Scarica']]) {
      const saved = await (await request(`/api/globals/career?locale=${locale}&draft=false`, undefined, true)).json();
      const bachelorTitle = locale === 'it' ? 'Risultati degli esami triennali' : 'Bachelor’s exam results';
      const jobs = [
        { branchName: 'education/trento-master', company: 'Università di Trento', role: 'Artificial Intelligence', summary: 'Master’s degree', color: '#1267ab', startDate: '2022-09-01', endDate: '2024-07-01', documents: [{ title, file: file.id }] },
        { branchName: 'education/trento-bachelor', company: 'Università di Trento', role: 'Computer Science', color: '#1267ab', documents: [{ title: bachelorTitle, file: bachelorFile.id }] },
        { branchName: 'research/thesis', company: 'Research', role: 'Researcher', color: '#12abcd', documents: [{ title: 'Research attachment', file: file.id }] },
      ];
      try {
        await update('career', locale, { jobs: jobs.map(({ documents, ...job }) => job), assets: jobs.map(({ branchName, documents }) => ({ branchName, documents, photo: branchName === 'education/trento-bachelor' ? degreePhoto.id : null })), _status: 'published' }, `&publishSpecificLocale=${locale}`);
        assert.equal((await fetch(new URL(degreePhoto.url, base))).status, 200);
        await page.goto(`${base}/${locale}/about?preview=1&previewSource=career`);
        for (const [degree, attachment, role] of [['master', file, 'Artificial Intelligence'], ['bachelor', bachelorFile, 'Computer Science']] as const) {
          const degreeRow = page.locator(`button[data-career-job="education/trento-${degree}"]`);
          await degreeRow.click();
          if (degree === 'master') {
            const period = locale === 'it' ? 'Set 2022 – Lug 2024' : 'Sep 2022 – Jul 2024';
            await expect(degreeRow.getByText(period, { exact: true })).toBeVisible();
            await expect(page.locator('#career-story article header')).toContainText(period);
          }
          const link = page.getByRole('link', { name: `${verb} ${degree === 'master' ? title : bachelorTitle} (PDF)`, exact: true });
          await expect(link).toHaveText(locale === 'it' ? 'Risultati degli esami' : 'Exam results');
          await expect(link.locator('svg.lucide-download')).toHaveCount(1);
          await expect(page.locator('#career-story article header')).toContainText(role);
          await expect(link).toHaveAttribute('href', attachment.url);
          await expect(link).toHaveAttribute('download', `massimo-stefan-${degree}s-exam-results.pdf`);
          await expect(page.locator('#career-story [data-pdf-document]')).toHaveCount(0);
          const download = page.waitForEvent('download');
          await link.click();
          const downloaded = await download;
          assert.equal(downloaded.suggestedFilename(), `massimo-stefan-${degree}s-exam-results.pdf`);
          assert.deepEqual(await readFile((await downloaded.path())!), pdfBytes);
          for (const [size, width, height] of [['desktop', 1280, 900], ['mobile', 390, 844]] as const) {
            await page.setViewportSize({ width, height });
            for (const theme of ['light', 'dark'] as const) {
              const dark = (await page.locator('html').getAttribute('class'))?.split(' ').includes('dark') ?? false;
              if (dark !== (theme === 'dark')) {
                if (width < 768) await page.getByRole('button', { name: locale === 'it' ? 'Apri navigazione' : 'Open navigation', exact: true }).click();
                await page.getByRole('button', { name: locale === 'it' ? 'Cambia tema' : 'Toggle theme', exact: true }).click();
                if (width < 768) await page.getByRole('button', { name: locale === 'it' ? 'Chiudi navigazione' : 'Close navigation', exact: true }).click();
              }
              await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/);
              await expect(link).toBeVisible();
              const storyBox = await page.locator('#career-story article').boundingBox();
              const buttonBox = await link.boundingBox();
              assert.ok(storyBox && buttonBox && buttonBox.y >= storyBox.y + storyBox.height && Math.abs(storyBox.x - buttonBox.x) < 1, 'Exam results must align left below the story, outside its metadata');
              await link.focus();
              await link.press('Tab');
              await page.keyboard.press('Shift+Tab');
              await expect(link).toBeFocused();
              await expect(page.locator('footer a').first()).toHaveCSS('color', theme === 'dark' ? 'rgba(255, 255, 255, 0.65)' : 'rgba(0, 0, 0, 0.65)');
              await stablePage(page);
              if (degree === 'bachelor') {
                const photo = page.locator('#career-story figure img');
                await expect(photo).toHaveAttribute('src', new URL(degreePhoto.url, base).href);
                await expect(photo).toBeVisible();
                assert.ok(await photo.evaluate((image) => (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0), 'Document-only degree photo must decode before every capture');
                const photoBox = await photo.locator('..').boundingBox();
                const storyBox = await page.locator('#career-story').boundingBox();
                assert.ok(photoBox && storyBox && photoBox.x >= storyBox.x && photoBox.x + photoBox.width <= storyBox.x + storyBox.width + 0.5, 'Degree portrait must fit the story panel');
                assert.ok(Math.abs(photoBox.x + photoBox.width / 2 - storyBox.x - storyBox.width / 2) < 1, 'Degree portrait must stay centered in both layouts');
                assert.ok((await link.boundingBox())!.y >= photoBox.y + photoBox.height, 'Degree portrait must appear before the results link');
              }
              await page.screenshot({ path: `.artifacts/playwright/master-download/${degree}-${locale}-${size}-${theme}.png`, fullPage: true, animations: 'disabled' });
              await link.hover();
              if ((locale === 'en' && size === 'desktop' && theme === 'light') || (locale === 'it' && size === 'mobile' && theme === 'dark')) {
                await page.screenshot({ path: `.artifacts/playwright/master-download/${degree}-${locale}-${size}-${theme}-hover.png`, fullPage: true, animations: 'disabled' });
              }
            }
          }
        }
        if (locale === 'it') {
          const englishBefore = await (await request('/api/globals/career?locale=en&draft=false', undefined, true)).json();
          await update('career', locale, { assets: jobs.map(({ branchName, documents }) => ({ branchName, photo: branchName === 'education/trento-bachelor' ? degreePhoto.id : null, documents: documents.map((document) => ({ ...document, title: branchName === 'education/trento-bachelor' ? null : document.title })) })), _status: 'published' }, '&publishSpecificLocale=it');
          await page.reload();
          await page.locator('button[data-career-job="education/trento-bachelor"]').click();
          const fallback = page.getByRole('link', { name: 'Scarica bachelor-grades.pdf (PDF)', exact: true });
          await expect(fallback).toHaveAttribute('href', bachelorFile.url);
          const download = page.waitForEvent('download');
          await fallback.click();
          const downloaded = await download;
          assert.equal(downloaded.suggestedFilename(), 'massimo-stefan-bachelors-exam-results.pdf');
          assert.deepEqual(await readFile((await downloaded.path())!), pdfBytes);
          const englishAfter = await (await request('/api/globals/career?locale=en&draft=false', undefined, true)).json();
          const titles = (assets: { documents: { title?: string | null }[] }[]) => assets.map((asset) => asset.documents.map((document) => document.title));
          assert.deepEqual(titles(englishAfter.assets), titles(englishBefore.assets));
        }
        await page.locator('button[data-career-job="research/thesis"]').click();
        await expect(page.locator('#career-story [data-pdf-document]')).toBeVisible();
      } finally {
        await update('career', locale, { jobs: saved.jobs, assets: saved.assets, _status: 'published' }, `&publishSpecificLocale=${locale}`);
      }
    }
  } finally { await browser.close(); }
});

test('public Journey selects undated experiences and combines filter groups on phones', { timeout: 60_000 }, async () => {
  const saved = await (await request('/api/globals/career?locale=en&draft=false', undefined, true)).json();
  const browser = await chromium.launch({ headless: true });
  try {
    await update('career', 'en', { _status: 'published', jobs: [
      { branchName: 'work/journey-undated', company: 'Journey fixture company', role: 'Undated Journey role', summary: 'Public undated Journey details' },
    ] }, '&publishSpecificLocale=en');
    const page = await browser.newPage({ viewport: { width: 320, height: 800 } });
    await page.goto(`${base}/en/about`);
    await expect(page.getByRole('heading', { name: 'Journey', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Expand journey', exact: true }).click();
    const filterToggle = page.getByRole('button', { name: /^Filter journey/ });
    const filters = page.getByRole('group', { name: 'Filter journey', includeHidden: true });
    const all = filters.getByRole('button', { name: 'All', exact: true, includeHidden: true });
    const experience = filters.getByRole('button', { name: 'Experience', exact: true, includeHidden: true });
    const projects = filters.getByRole('button', { name: 'Projects', exact: true, includeHidden: true });
    const active = filters.locator('button[data-filter-group][aria-pressed="true"]');
    const chooseGroup = async (choice: typeof experience) => {
      await filterToggle.click();
      await all.click();
      if (choice !== all) await choice.click();
      await expect(filters).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(filterToggle).toBeFocused();
    };
    await expect(all).toHaveAttribute('aria-pressed', 'true');
    await expect(active).toHaveCount(1);
    await chooseGroup(experience);
    await expect(experience).toHaveAttribute('aria-pressed', 'true');
    await expect(active).toHaveCount(1);
    const row = page.locator('main nav li[data-entry] button').filter({ hasText: 'Undated Journey role' });
    await expect(row).toBeVisible();
    await row.click();
    await expect(page.getByText('Public undated Journey details', { exact: true })).toBeVisible();
    await expect(page.locator('#career-story').getByText('Dates not provided', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Expand journey', exact: true }).click();
    await chooseGroup(projects);
    await expect(projects).toHaveAttribute('aria-pressed', 'true');
    await expect(experience).toHaveAttribute('aria-pressed', 'false');
    await expect(active).toHaveCount(1);
    await chooseGroup(experience);
    await expect(experience).toHaveAttribute('aria-pressed', 'true');
    await expect(projects).toHaveAttribute('aria-pressed', 'false');
    await expect(row).toBeVisible();
    await filterToggle.click();
    await projects.click();
    await expect(all).toHaveAttribute('aria-pressed', 'true');
    await expect(experience).toHaveAttribute('aria-pressed', 'false');
    await expect(projects).toHaveAttribute('aria-pressed', 'false');
    expect(new URL(page.url()).searchParams.getAll('show')).toEqual([]);
    await experience.click();
    await expect(experience).toHaveAttribute('aria-pressed', 'true');
    await experience.click();
    await expect(all).toHaveAttribute('aria-pressed', 'true');
    await all.click();
    await page.keyboard.press('Escape');
    await expect(all).toHaveAttribute('aria-pressed', 'true');
    await expect(active).toHaveCount(1);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Journey overflows at 320px');
  } finally {
    await browser.close();
    await update('career', 'en', { jobs: saved.jobs, assets: saved.assets, _status: 'published' }, '&publishSpecificLocale=en');
  }
});
