import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { mkdir, mkdtemp, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createPreviewServer } from './private-proxy.mjs';

const head = 'a'.repeat(40);
const host = 'pr-173.preview.mstefan.dev';
const now = 1_800_000_000_000;

async function listen(server, socketPath) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketPath, () => { server.off('error', reject); resolve(); });
  });
  return server.address();
}

async function close(server) {
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}

function send(socketPath, path = '/en/about', method = 'GET', headers = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ socketPath, path, method,
      headers: { host, ...headers }, agent: false }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('private preview routing and boundaries', async t => {
  const stateDir = await mkdtemp('/tmp/pv-');
  let received;
  const child = createServer((req, res) => {
    received = { url: req.url, headers: req.headers };
    if (req.headers.rsc === '1') {
      res.writeHead(200, { 'Content-Type': 'text/x-component' });
    } else if (req.url === '/external-redirect') {
      res.writeHead(302, { Location: 'https://example.invalid/steal' });
    } else if (req.url === '/safe-redirect') {
      res.writeHead(307, { Location: '/it/about' });
    } else {
      res.writeHead(200, { 'Content-Type':'text/plain', 'Set-Cookie':'fixture=example; Secure; HttpOnly',
        'Cache-Control':'public, max-age=3600', 'X-Preview-Revision':'forged' });
    }
    res.end('child page');
  });
  const socketDir = join(stateDir, 'sockets', 'pr-173', head);
  await mkdir(socketDir, { recursive: true });
  await listen(child, join(socketDir, 'http.sock'));
  const proxy = createPreviewServer({ stateDir, now: () => now });
  const proxySocket = await listen(proxy, join(stateDir, 'proxy.sock'));
  const manifest = join(stateDir, 'pr-173.json');
  const route = { head, expiresAt: now + 60_000 };
  const save = value => writeFile(manifest, JSON.stringify(value));
  try {
    await t.test('missing, expired, and malformed routes fail closed', async () => {
      assert.equal((await send(proxySocket)).status, 404);
      for (const invalid of [
        { ...route, expiresAt: now }, { ...route, port: 32000 }, { ...route, socketPath: '/tmp/other.sock' },
        { ...route, head: '../other' }, { ...route, head: [head] }, { ...route, hostname: 'example.invalid' },
      ]) {
        await save(invalid);
        assert.equal((await send(proxySocket)).status, 404);
      }
      await writeFile(manifest, '{broken');
      assert.equal((await send(proxySocket)).status, 404);
    });
    await t.test('GET and HEAD reach only the derived child socket and remove credentials', async () => {
      await save(route);
      const result = await send(proxySocket, '/it/about?tab=role', 'GET', {
        cookie:'private=value', authorization:'Bearer private', 'x-forwarded-host':'example.invalid',
        'tailscale-user-login':'someone@example.invalid', accept:'text/html',
      });
      assert.equal(result.status, 200);
      assert.equal(result.body, 'child page');
      assert.equal(result.headers['x-preview-revision'], head);
      assert.equal(result.headers['cache-control'], 'no-store');
      assert.equal(result.headers['x-robots-tag'], 'noindex, nofollow');
      assert.equal(result.headers['set-cookie'], undefined);
      assert.equal(received.url, '/it/about?tab=role');
      assert.equal(received.headers.host, host);
      assert.equal(received.headers.accept, 'text/html');
      for (const key of ['cookie','authorization','x-forwarded-host','tailscale-user-login']) {
        assert.equal(received.headers[key], undefined);
      }
      const headResult = await send(proxySocket, '/en/about', 'HEAD');
      assert.equal(headResult.status, 200);
      assert.equal(headResult.body, '');
      assert.equal((await send(proxySocket, '/en/about', 'POST')).status, 405);
    });
    await t.test('client navigation reaches the preview as a component request', async () => {
      await save(route);
      const navigation = {
        rsc: '1',
        'next-router-state-tree': encodeURIComponent(JSON.stringify(['', { children: ['it', {}] }])),
        'next-router-prefetch': '1',
        'next-router-segment-prefetch': '/_tree',
        'next-url': '/it',
      };
      const result = await send(proxySocket, '/en?_rsc=abc', 'GET', {
        ...navigation, cookie: 'session=test', authorization: 'Bearer test', 'next-action': 'ignored',
      });
      assert.equal(result.headers['content-type'], 'text/x-component');
      assert.equal(received.url, '/en?_rsc=abc');
      for (const [name, value] of Object.entries(navigation)) assert.equal(received.headers[name], value);
      for (const name of ['cookie', 'authorization', 'next-action']) assert.equal(received.headers[name], undefined);
    });
    await t.test('published uploads and screenshot store are available on active routes', async () => {
      for (const path of ['/api/media/file/my_photo-1.jpeg', '/api/documents/file/my%20file.pdf']) {
        assert.equal((await send(proxySocket, path)).status, 200);
        assert.equal(received.url, path);
      }
      for (const path of ['/api/media', '/api/media/file/x.json', '/api/documents/file/a.pdf?draft=1',
        '/api/media/file/a%2Fb.png', '/api/media/file/a.png/other']) {
        assert.equal((await send(proxySocket, path)).status, 404);
      }
      const path = `/website-previews/${'a'.repeat(64)}/it-mobile.png`;
      const result = await send(proxySocket, path);
      assert.equal(result.status, 307);
      assert.equal(result.headers.location, 'https://previews.mstefan.dev' + path);
      assert.equal(result.headers['referrer-policy'], 'no-referrer');
    });
    await t.test('host and hidden CMS paths reject encoded alternatives', async () => {
      for (const alternate of ['example.invalid','pr-0173.preview.mstefan.dev',host+':3150',host.toUpperCase()]) {
        assert.equal((await send(proxySocket, '/en/about', 'GET', {host:alternate})).status, 404);
      }
      for (const path of ['/admin','/api/users/me','/%61dmin','/en/../admin','/%2fadmin',
        '/en/about?preview=1','/en/about?draft=true','/en/about?previewSource=career']) {
        assert.equal((await send(proxySocket, path)).status, 404, path);
      }
    });
    await t.test('redirects stay on the same preview origin', async () => {
      const external = await send(proxySocket, '/external-redirect');
      assert.equal(external.status, 502);
      assert.equal(external.headers.location, undefined);
      const local = await send(proxySocket, '/safe-redirect');
      assert.equal(local.status, 307);
      assert.equal(local.headers.location, '/it/about');
    });
    await t.test('a child socket symlink is rejected', async () => {
      const socket = join(socketDir, 'http.sock');
      const saved = join(socketDir, 'saved.sock');
      await rename(socket, saved);
      try {
        await symlink(saved, socket);
        assert.equal((await send(proxySocket)).status, 502);
      } finally {
        await unlink(socket);
        await rename(saved, socket);
      }
    });
    await t.test('a new manifest revision uses its own socket and never the previous child', async () => {
      await save({ ...route, head: 'b'.repeat(40) });
      const response = await send(proxySocket);
      assert.equal(response.status, 502);
      assert.equal(response.headers['x-preview-revision'], 'b'.repeat(40));
      await save(route);
    });
    await t.test('closed child returns an unavailable response', async () => {
      await close(child);
      assert.equal((await send(proxySocket)).status, 502);
    });
  } finally {
    await close(proxy);
    if (child.listening) await close(child);
    await rm(stateDir, { recursive:true });
  }
});

test('concurrent PR routes update and withdraw independently', async () => {
  const stateDir = await mkdtemp('/tmp/pv-');
  const children = [];
  const proxy = createPreviewServer({ stateDir, now: () => now });
  async function publish(number, revision, content) {
    const directory = join(stateDir, 'sockets', `pr-${number}`, revision);
    await mkdir(directory, { recursive: true });
    const child = createServer((req, res) => res.end(content));
    children.push(child);
    await listen(child, join(directory, 'http.sock'));
    const pending = join(stateDir, `pr-${number}.pending`);
    await writeFile(pending, JSON.stringify({ head: revision, expiresAt: now + 60_000 }));
    await rename(pending, join(stateDir, `pr-${number}.json`));
  }
  const proxySocket = await listen(proxy, join(stateDir, 'proxy.sock'));
  const sendPR = number => send(proxySocket, '/en/about', 'GET', {
    host: `pr-${number}.preview.mstefan.dev`,
  });
  try {
    await publish(173, head, 'first PR');
    await publish(174, 'b'.repeat(40), 'second PR');
    const initial = await Promise.all([sendPR(173), sendPR(174)]);
    assert.deepEqual(initial.map(r => [r.status, r.body, r.headers['x-preview-revision']]), [
      [200, 'first PR', head], [200, 'second PR', 'b'.repeat(40)],
    ]);
    await publish(173, 'c'.repeat(40), 'updated first PR');
    const updated = await Promise.all([sendPR(173), sendPR(174)]);
    assert.deepEqual(updated.map(r => [r.body, r.headers['x-preview-revision']]), [
      ['updated first PR', 'c'.repeat(40)], ['second PR', 'b'.repeat(40)],
    ]);
    await unlink(join(stateDir, 'pr-173.json'));
    const closed = await Promise.all([sendPR(173), sendPR(174)]);
    assert.deepEqual(closed.map(r => [r.status, r.body]), [[404, ''], [200, 'second PR']]);
  } finally {
    await close(proxy);
    for (const child of children) await close(child);
    await rm(stateDir, { recursive: true });
  }
});
