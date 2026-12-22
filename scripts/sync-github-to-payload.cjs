#!/usr/bin/env node
const { createHmac } = require('node:crypto');

function buildSuggestion(repo, technologies = []) {
  return { action: 'updated', repository: { name: repo.name, full_name: repo.full_name, html_url: repo.html_url, language: repo.language, private: repo.private, fork: repo.fork, archived: repo.archived, pushed_at: repo.pushed_at, owner: { login: repo.owner?.login } }, evidence: { source: 'github', technologies } };
}

async function main() {
  const owner = process.env.GITHUB_USER || 'Itakello';
  const apply = process.argv.includes('--apply');
  const headers = { Accept: 'application/vnd.github+json' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const proposals = [];
  for (let page = 1; ; page++) {
    const response = await fetch(`https://api.github.com/users/${owner}/repos?per_page=100&page=${page}`, { headers });
    if (!response.ok) throw new Error(`GitHub discovery failed (${response.status})`);
    const repos = await response.json();
    for (const repo of repos.filter(r => !r.private && !r.archived && !r.fork && r.name.toLowerCase() !== owner.toLowerCase())) {
      const manifest = await fetch(`https://api.github.com/repos/${repo.full_name}/contents/.github/project-technologies.json`, { headers });
      let technologies = [];
      if (manifest.ok) {
        const file = await manifest.json();
        const content = JSON.parse(Buffer.from(file.content, 'base64').toString('utf8'));
        if (content.schemaVersion !== 1 || !Array.isArray(content.technologies) || !content.technologies.every(t => typeof t === 'string')) throw new Error('Invalid technology manifest');
        technologies = content.technologies;
      } else if (manifest.status !== 404) throw new Error(`GitHub manifest lookup failed (${manifest.status})`);
      const proposal = buildSuggestion(repo, technologies);
      if (apply) {
        const endpoint = process.env.PAYLOAD_SUGGESTIONS_URL;
        const secret = process.env.GITHUB_WEBHOOK_SECRET;
        if (!endpoint || !secret) throw new Error('PAYLOAD_SUGGESTIONS_URL and GITHUB_WEBHOOK_SECRET are required');
        const url = new URL(endpoint);
        if (url.href !== 'https://www.mstefan.dev/api/webhooks/github') throw new Error('Expected HTTPS GitHub webhook endpoint');
        const body = JSON.stringify(proposal);
        const sent = await fetch(url, { method: 'POST', redirect: 'error', body, headers: {
          'content-type': 'application/json', 'x-github-event': 'repository',
          'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`,
        }});
        if (!sent.ok) throw new Error(`Suggestion delivery failed (${sent.status})`);
      }
      proposals.push(proposal);
    }
    if (repos.length < 100) break;
  }
  console.log(JSON.stringify({ status: apply ? 'suggested' : 'preview', repositories: proposals }, null, 2));
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { buildSuggestion };
