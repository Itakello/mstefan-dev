import { createServer, request as upstreamRequest } from 'node:http';
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const hostPattern = /^pr-([1-9]\d*)\.preview\.mstefan\.dev$/;
const responseHeaders = new Set(['content-type', 'content-encoding', 'content-length', 'content-range', 'accept-ranges', 'vary']);
const requestHeaders = [
  'accept', 'accept-language', 'accept-encoding', 'range',
  'rsc', 'next-router-state-tree', 'next-router-prefetch', 'next-router-segment-prefetch', 'next-url',
];

async function routeFor(stateDir, number, now) {
  try {
    const text = await readFile(join(stateDir, `pr-${number}.json`), 'utf8');
    if (text.length > 1024) return null;
    const route = JSON.parse(text);
    if (!route || Object.keys(route).sort().join(',') !== 'expiresAt,head' ||
        typeof route.head !== 'string' || !/^[a-f0-9]{40}$/.test(route.head) ||
        !Number.isSafeInteger(route.expiresAt) || route.expiresAt <= now()) return null;
    return route;
  } catch {
    return null;
  }
}

function allowedPath(raw, host) {
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return false;
  try {
    const url = new URL(raw, `https://${host}`);
    const decoded = decodeURIComponent(url.pathname);
    if (decoded.startsWith('//') || decoded.includes('%') || decoded.includes('\\')) return false;
    const path = new URL(decoded, `https://${host}`).pathname;
    const upload = /^\/api\/(?:media\/file\/[\w. -]+\.(?:png|jpe?g|webp|gif)|documents\/file\/[\w. -]+\.pdf)$/i.test(decoded);
    return (upload || !path.split('/').some(part => /^(admin|api)$/i.test(part))) &&
      ![...url.searchParams.keys()].some(key => /^(preview|previewSource|draft)$/i.test(key));
  } catch {
    return false;
  }
}

export function createPreviewServer({ stateDir, now = Date.now, upstreamTimeoutMs = 15_000 }) {
  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    const reject = status => { res.writeHead(status); res.end(); };
    const host = req.headers.host;
    const match = typeof host === 'string' && host.match(hostPattern);
    if (!match || !Number.isSafeInteger(Number(match[1]))) return reject(404);
    if (!['GET', 'HEAD'].includes(req.method)) {
      res.setHeader('Allow', 'GET, HEAD');
      return reject(405);
    }
    if (!allowedPath(req.url, host)) return reject(404);
    const route = await routeFor(stateDir, match[1], now);
    if (!route) return reject(404);
    res.setHeader('X-Preview-Revision', route.head);
    if (/^\/website-previews\/[a-f0-9]{64}\/(en|it)-(desktop|mobile)\.png$/.test(req.url)) {
      res.writeHead(307, { Location: `https://previews.mstefan.dev${req.url}`, 'Referrer-Policy': 'no-referrer' });
      return res.end();
    }
    const headers = { host };
    for (const name of requestHeaders) {
      if (req.headers[name] !== undefined) headers[name] = req.headers[name];
    }
    const socketPath = join(stateDir, 'sockets', `pr-${match[1]}`, route.head, 'http.sock');
    try {
      if (!(await lstat(socketPath)).isSocket()) return reject(502);
    } catch {
      return reject(502);
    }
    const upstream = upstreamRequest({ socketPath,
      method: req.method, path: req.url, headers, agent: false }, response => {
      let location;
      if (response.headers.location !== undefined) {
        try {
          const destination = new URL(response.headers.location, `https://${host}`);
          if (destination.origin !== `https://${host}` || destination.username || destination.password ||
              !allowedPath(destination.pathname + destination.search, host)) throw new Error();
          location = destination.pathname + destination.search + destination.hash;
        } catch {
          response.resume();
          return reject(502);
        }
      }
      for (const [name, value] of Object.entries(response.headers)) {
        if (responseHeaders.has(name) && value !== undefined) res.setHeader(name, value);
      }
      if (location !== undefined) res.setHeader('Location', location);
      res.writeHead(response.statusCode);
      response.on('error', () => res.destroy());
      response.pipe(res);
    });
    upstream.setTimeout(upstreamTimeoutMs, () => upstream.destroy());
    upstream.on('error', () => {
      if (res.headersSent) res.destroy();
      else reject(502);
    });
    res.on('close', () => upstream.destroy());
    upstream.end();
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const stateDir = process.env.PR_PREVIEW_STATE_DIR ?? '/var/lib/mstefan_private_previews';
  createPreviewServer({ stateDir }).listen(3150, '127.0.0.1');
}
