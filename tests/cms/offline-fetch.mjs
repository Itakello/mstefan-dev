// Only loaded by the disposable CMS test server; never by the deployed application.
import { readFileSync, writeFileSync } from 'node:fs';

const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (process.env.VISUAL_CONTACT_OUTBOX &&
      url.href === 'https://api.cloudflare.com/client/v4/accounts/visual-review/email/sending/send') {
    const mail = JSON.parse(init.body);
    if (mail.reply_to === 'unavailable@example.test') return new Response(null, { status: 503 });
    writeFileSync(process.env.VISUAL_CONTACT_OUTBOX, JSON.stringify(mail), { mode: 0o600 });
    return Response.json({ success: true, result: { queued: [mail.to] } });
  }
  if (url.hostname === 'api.github.com') return Response.json(process.env.WORK_CONTENT_REVIEW_FIXTURE
    ? JSON.parse(readFileSync(process.env.WORK_CONTENT_REVIEW_FIXTURE, 'utf8')).repos ?? []
    : process.env.VISUAL_PAYLOAD_FIXTURE_STATE ? [{ html_url: 'https://github.com/Itakello/mstefan-dev', created_at: '2025-01-01T00:00:00Z' }] : []);
  if (url.hostname === 'api.iconify.design' && process.env.WORK_CONTENT_REVIEW_FIXTURE) return realFetch(input, init);
  if (url.hostname === 'api.iconify.design') {
    const statePath = process.env.VISUAL_ICON_FIXTURE_STATE;
    const state = JSON.parse(readFileSync(statePath, 'utf8'));
    state.requests++;
    writeFileSync(statePath, JSON.stringify(state), { mode: 0o600 });
    if (state.mode === 'error' || state.mode === 'rate-limited') {
      return new Response('Icon provider temporarily unavailable', { status: state.mode === 'rate-limited' ? 429 : 503, headers: { 'retry-after': '0' } });
    }
    if (url.pathname.endsWith('.json')) {
      const names = url.searchParams.get('icons').split(',');
      return Response.json({ prefix: url.pathname.slice(1, -5), icons: Object.fromEntries(names.map(name => [name, { body: '<path fill="currentColor"/>' }])) });
    }
    return new Response('<svg viewBox="0 0 24 24"><path fill="currentColor" d="M2 2h20v20H2z" /></svg>', {
      headers: { 'content-type': 'image/svg+xml' },
    });
  }
  if (!['127.0.0.1', 'localhost'].includes(url.hostname)) throw new Error(`Unexpected external request in CMS test: ${url.hostname}`);
  return realFetch(input, { ...init, redirect: 'error' });
};
