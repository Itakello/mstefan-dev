// Test preload only: no production fallback or provider access.
import './offline-fetch.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { once } from 'node:events';
import { urlToHttpOptions } from 'node:url';

const fixtureRows = [
  ['mstefan.dev', 'https://www.mstefan.dev', 'Personal website fixture.', 'Sito personale di prova.'],
  ['The Karakal Times', 'https://www.thekarakaltimes.com', 'Client website fixture.', 'Sito cliente di prova.'],
  ['LLM Interaction Simulator', null, 'Framework for simulating and analysing LLM interactions in hierarchical social settings.', 'Framework per simulare e analizzare le interazioni tra LLM in contesti sociali gerarchici.'],
].map(([name, website, en, it], index) => ({ id: `visual-project-${index}`, properties: {
  Type: { type: "select", select: { name: index === 2 ? "Research" : "Website" } },
  Year: { number: [2025, 2026, 2024][index] }, Tags: { multi_select: (index === 2 ? ["Python"] : ["TypeScript", "Next.js", "React"]).map(name => ({ name })) },
  Name: { title: [{ plain_text: name }] }, Status: { status: { name: 'Added' } },
  Summary: { rich_text: [{ plain_text: en }] }, 'Summary IT': { rich_text: [{ plain_text: it }] },
  URL: { url: index === 1 ? null : `https://github.com/fixture/project-${index}` }, 'Website URL': { type: 'url', url: website },
} }));
fixtureRows[2].properties.URL = { url: 'https://github.com/mobs-fbk/llm_interaction_simulator' };
const previewImages = (...items) => ({ type: 'rich_text', rich_text: [{ plain_text: JSON.stringify(items) }] });
const diagram = { url: '/work-previews/llm-experiment.png', label: 'Experiment design', labelIT: 'Disegno sperimentale' };
if (process.env.SITE_DEPLOYMENT !== 'private') {
  fixtureRows[2].properties['Preview images'] = previewImages(diagram);
}
const simulatorRow = { ...fixtureRows[2], properties: { ...fixtureRows[2].properties,
  'Preview images': previewImages(diagram,
    { url: '/work-previews/llm-persuasion.json', label: 'Persuasion', labelIT: 'Persuasione' },
    { url: '/work-previews/llm-hostility.json', label: 'Hostility', labelIT: 'Ostilità' },
    { url: '/work-previews/llm-escape.json', label: 'Escape', labelIT: 'Evasione' }),
} };
fixtureRows[0].properties.URL = { url: 'https://github.com/Itakello/mstefan-dev' };
fixtureRows[2].properties['Paper URL'] = { type: 'url', url: 'https://arxiv.org/pdf/2410.07109' };
fixtureRows[2].properties['Slides URL'] = { type: 'url', url: 'https://example.com/research-slides.pdf' };
fixtureRows[2].properties.Publication = { rich_text: [{ plain_text: 'Co-author · I Want to Break Free! (TMLR, 2025)' }] };
const plantalotRow = { id: 'visual-plantalot', properties: {
  ...fixtureRows[0].properties,
  Name: { title: [{ plain_text: 'Plantalot' }] },
  Type: { type: 'select', select: { name: 'Tool' } },
  Year: { number: 2023 },
  URL: { url: 'https://github.com/Itakello/Plantalot' },
  'Website URL': { type: 'url', url: null },
  Summary: { rich_text: [{ plain_text: 'Plan your garden.' }] },
  'Summary IT': { rich_text: [{ plain_text: 'Organizza il tuo orto.' }] },
  'Preview images': previewImages({ url: '/work-previews/plantalot-design.png', label: 'Garden design', labelIT: 'Progetto dell’orto' }),
} };
const mediaRow = { ...fixtureRows[2], id: 'visual-physiq', properties: { ...fixtureRows[2].properties,
  Name: { title: [{ plain_text: 'PhysIQ' }] },
  Summary: { rich_text: [{ plain_text: 'Research media fixture for production Work integration.' }] },
  'Summary IT': { rich_text: [{ plain_text: 'Media di ricerca di prova per la pagina Work.' }] },
  URL: { url: 'https://github.com/fixture/physiq' }, Publication: { rich_text: [] },
  'Preview images': { type: 'rich_text', rich_text: [{ plain_text: JSON.stringify([
    { url: '/work-previews/physiq-puzzles.png', label: 'Puzzles', labelIT: 'Puzzle' },
    { url: '/work-previews/physiq-results.png', label: 'Results', labelIT: 'Risultati' },
  ]) }] },
  'Slides URL': { type: 'url', url: 'https://example.com/physiq.pptx' },
  'Slides preview URL': { type: 'url', url: 'https://www.mstefan.dev/presentations/physiq/index.html' },
} };
const journeyRows = [
  { ...mediaRow, properties: { ...mediaRow.properties, URL: { url: 'https://github.com/Itakello/PhysIQ' }, Year: { number: 2025 } } },
  fixtureRows[2],
  ...[
    ['Pruning & ToM', 'https://github.com/Itakello/prune_on_tom', 2025],
    ['Lecture Summarizer', 'https://github.com/Itakello/Lecture_summarizer', 2023],
  ].map(([name, url, year], index) => ({ id: `journey-project-${index}`, properties: {
    ...fixtureRows[2].properties, Name: { title: [{ plain_text: name }] }, URL: { url }, Year: { number: year },
    'Paper URL': { type: 'url', url: null }, 'Slides URL': { type: 'url', url: null }, Publication: { rich_text: [] },
  } })),
];
const recRow = { ...fixtureRows[2], id: 'visual-rec', properties: { ...fixtureRows[2].properties,
  Name: { title: [{ plain_text: 'REC' }] },
  URL: { url: 'https://github.com/Itakello/REC' },
  Summary: { rich_text: [{ plain_text: 'Visual grounding comparison fixture.' }] },
  'Summary IT': { rich_text: [{ plain_text: 'Confronto di visual grounding per la verifica locale.' }] },
  'Paper URL': { type: 'url', url: null }, 'Slides URL': { type: 'url', url: null }, Publication: { rich_text: [] },
  'Preview images': previewImages(
    { url: 'https://raw.githubusercontent.com/Itakello/REC/e27712394540e48d2dd52c2ea51d29e089112f21/samples/highlighting_modalities_sample.jpg', label: 'Highlighting comparison', labelIT: 'Confronto delle evidenziazioni' },
    { url: '/work-previews/physiq-puzzles.png', label: 'Puzzles', labelIT: 'Puzzle' },
  ),
} };
const featuredMediaRow = { ...mediaRow, properties: { ...mediaRow.properties,
  Name: { title: [{ plain_text: 'Job Application Toolkit' }] },
  URL: { url: 'https://github.com/Itakello/ai_agents' },
  'Preview images': previewImages(
    { url: '/work-previews/physiq-simulation.mp4', label: 'Simulation', labelIT: 'Simulazione' },
    { url: '/work-previews/physiq-puzzles.png', label: 'Puzzles', labelIT: 'Puzzle' },
  ),
} };
const stackRows = [['TypeScript', 'Language', 'logos:typescript-icon'], ['Python', 'Language', 'logos:python'], ['Next.js', 'Framework', 'logos:nextjs-icon'], ['React', 'Library', 'logos:react'], ['React · DOM', 'Library', 'logos:react-router'], ['Node.js', 'Runtime', 'logos:nodejs-icon'], ['GitHub Actions', 'Infrastructure', 'logos:github-actions'], ['Notion', 'Integration', 'logos:notion-icon'], ['pnpm', 'CLI', 'logos:pnpm'], ['Tailwind CSS', 'Framework', 'logos:tailwindcss-icon'], ['MongoDB', 'Database', 'logos:mongodb-icon'], ['AWS', 'Cloud', 'logos:aws'], ['Docker', 'Infrastructure', 'logos:docker-icon']].map(([name, category, iconKey], index) => ({ id: `visual-stack-${index}`, properties: {
  Name: { title: [{ plain_text: name }] }, Category: { select: { name: category } }, 'Icon key': { rich_text: [{ plain_text: process.env.VISUAL_NOTION_FIXTURE_TOKEN ? `fixture:icon-${index}` : iconKey }] },
} }));
function fixturePayload() {
  const mode = readFileSync(process.env.VISUAL_NOTION_FIXTURE_STATE, 'utf8').trim();
  if (mode === 'error') return { status: 503, body: { object: 'error', code: 'service_unavailable', message: 'Synthetic publication outage' } };
  if (!['multiple', 'one', 'empty', 'dense', 'publication', 'changedsummary', 'changedicon', 'recovered', 'pages', 'media', 'featured-media', 'journey', 'rec-comparison', 'academic-projects'].includes(mode)) throw new Error('Unexpected publication fixture state');
  const denseRow = { ...fixtureRows[0], properties: { ...fixtureRows[0].properties, Tags: { multi_select: stackRows.map(row => ({ name: row.properties.Name.title[0].plain_text })) } } };
  const publicationRows = [...fixtureRows, plantalotRow].map(row => row === plantalotRow ? { ...row, properties: { ...row.properties,
    Name: mode === 'changedsummary' ? { title: [{ plain_text: 'Renamed portfolio' }] } : row.properties.Name,
    ...(mode === 'changedsummary' || mode === 'recovered' ? {
      Summary: { rich_text: [{ plain_text: mode === 'changedsummary' ? 'Changed publication fixture.' : 'Recovered publication fixture.' }] },
      'Summary IT': { rich_text: [{ plain_text: mode === 'changedsummary' ? 'Pubblicazione di prova aggiornata.' : 'Pubblicazione di prova ripristinata.' }] },
    } : {}),
  } } : row);
  const pageRow = { ...fixtureRows[0], properties: { ...fixtureRows[0].properties, 'Preview URLs': { type: 'rich_text', rich_text: [{ plain_text: 'https://www.mstefan.dev/en/about\nhttps://www.mstefan.dev/en/projects' }] } } };
  const rows = mode === 'academic-projects' ? [fixtureRows[0], fixtureRows[1], simulatorRow, ...JSON.parse(readFileSync(new URL('../fixtures/academic-projects.json', import.meta.url), 'utf8'))] : mode === 'rec-comparison' ? [...fixtureRows, recRow] : mode === 'journey' ? journeyRows : mode === 'featured-media' ? [...fixtureRows, featuredMediaRow] : mode === 'media' ? [fixtureRows[0], fixtureRows[1], simulatorRow, mediaRow] : mode === 'pages' ? [pageRow, fixtureRows[1]] : mode === 'dense' ? [denseRow] : mode === 'empty' ? [] : mode === 'one' ? fixtureRows.slice(0, 1)
    : ['publication', 'changedsummary', 'changedicon', 'recovered'].includes(mode) ? publicationRows : fixtureRows;
  return { status: 200, body: { object: 'list', results: rows, has_more: false, next_cursor: null } };
}
const provider = http.createServer((request, response) => {
  if (request.headers.authorization !== `Bearer ${process.env.VISUAL_NOTION_FIXTURE_TOKEN || 'visual-review-fixture'}`
      || request.method !== 'POST' || !['/v1/databases/visual-review-fixture/query', '/v1/databases/visual-stack-fixture/query'].includes(request.url)) {
    response.writeHead(400).end('Unexpected fixture request');
    return;
  }
  let query = '';
  request.on('data', chunk => { query += chunk; });
  request.on('end', () => {
    const parsed = JSON.parse(query);
    if (request.url === '/v1/databases/visual-stack-fixture/query') {
      if (parsed.filter || parsed.start_cursor) { response.writeHead(400).end('Unexpected Stack query'); return; }
      const changedIcon = readFileSync(process.env.VISUAL_NOTION_FIXTURE_STATE, 'utf8').trim() === 'changedicon';
      const academicStack = { id: 'visual-openai', properties: { Name: { title: [{ plain_text: 'OpenAI' }] }, Category: { select: { name: 'Platform' } }, 'Icon key': { rich_text: [{ plain_text: 'simple-icons:openai' }] } } };
      const sourceRows = readFileSync(process.env.VISUAL_NOTION_FIXTURE_STATE, 'utf8').trim() === 'academic-projects' ? [...stackRows, academicStack] : process.env.WORK_CONTENT_REVIEW_FIXTURE ? JSON.parse(readFileSync(process.env.WORK_CONTENT_REVIEW_FIXTURE, 'utf8')).stack : stackRows;
      const rows = sourceRows.map((row, index) => changedIcon && index === 0 ? { ...row, properties: { ...row.properties,
        'Icon key': { rich_text: [{ plain_text: 'logos:typescript' }] },
      } } : row);
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ object: 'list', results: rows, has_more: false, next_cursor: null }));
      return;
    }
    if (parsed.filter?.property !== 'Status' || parsed.filter?.status?.equals !== 'Added' || parsed.start_cursor) {
      response.writeHead(400).end('Unexpected publication query');
      return;
    }
    const review = process.env.WORK_CONTENT_REVIEW_FIXTURE;
    const { status, body } = review
      ? { status: 200, body: { object: 'list', results: JSON.parse(readFileSync(review, 'utf8')).projects.filter(row => row.properties.Status?.status?.name === 'Added'), has_more: false, next_cursor: null } }
      : fixturePayload();
    response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
});
provider.listen(0, '127.0.0.1');
await once(provider, 'listening');
provider.unref();
// Intercept the native boundary as Next bundles the SDK's node-fetch implementation.
const localRequest = http.request;
function normalizeRequest(input, args) {
  if (typeof input === 'string' || input instanceof URL) {
    const overrides = args[0] && typeof args[0] === 'object' ? args.shift() : {};
    return { options: { ...urlToHttpOptions(new URL(input)), ...overrides }, args };
  }
  return { options: input, args };
}
https.request = function fixtureRequest(input, ...args) {
  const request = normalizeRequest(input, args);
  const options = request.options;
  if (options.hostname !== 'api.notion.com' || options.socketPath) throw new Error(`Unexpected HTTPS request in visual fixture: ${options.hostname}`);
  return localRequest({ ...options, protocol: 'http:', hostname: '127.0.0.1', host: '127.0.0.1', port: provider.address().port }, ...request.args);
};
http.request = function offlineRequest(input, ...args) {
  const request = normalizeRequest(input, args);
  const hostname = request.options.hostname || request.options.host;
  if (!['127.0.0.1', 'localhost'].includes(hostname) || request.options.socketPath) throw new Error(`Unexpected HTTP request in visual fixture: ${hostname}`);
  return localRequest(request.options, ...request.args);
};
for (const transport of [http, https]) {
  transport.get = (...args) => { const request = transport.request(...args); request.end(); return request; };
}
syncBuiltinESMExports();
