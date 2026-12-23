import { selectionSlugs } from "../../lib/selectionSlugs";
import { getPayload } from 'payload';
import config from '../../payload.config';
// @ts-expect-error Test fixture is plain JavaScript.
import { importedExperienceBranch, visualPortfolioRows } from '../fixtures/portfolio-visual.mjs';
import { tmpdir } from 'node:os';
import { dirname, basename, join } from 'node:path';
import { existsSync, realpathSync, statfsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';

const state = process.env.VISUAL_PAYLOAD_FIXTURE_STATE;
const dataDir = process.env.PAYLOAD_DATA_DIR;
const resolvedDataDir = dataDir ? realpathSync(dataDir) : undefined;
const hostedCanary = resolvedDataDir === '/data' &&
  process.env.SITE_DEPLOYMENT === 'private' &&
  existsSync('/run/private-start.mjs') &&
  statfsSync('/data').type === 0x01021994; // The preview host provides a disposable tmpfs.
const localFixture = resolvedDataDir &&
  dirname(resolvedDataDir) === realpathSync(tmpdir()) &&
  /^payload-(visual-review|http-test)-[a-zA-Z0-9]{6}$/.test(basename(resolvedDataDir));
if (!state || !dataDir || dirname(state) !== dataDir || (!localFixture && !hostedCanary)) {
  throw new Error('An isolated visual Payload data directory and state file are required.');
}
const mode = process.argv[2] || 'multiple';
const payload = await getPayload({ config });
try {
  const { projects, stack } = visualPortfolioRows(mode);
  await payload.delete({ collection: 'projects', where: {}, overrideAccess: true, context: { skipPortfolioRevalidation: true } });
  await payload.delete({ collection: 'technologies', where: {}, overrideAccess: true, context: { skipPortfolioRevalidation: true } });
  const slugs = selectionSlugs(projects.map((row: any) => row.properties.Name.title[0].plain_text));
  const ids = new Map<string, number>();
  const categories: Record<string, string> = { Language: 'Languages & Markup', Framework: 'Frameworks & Runtimes', Runtime: 'Frameworks & Runtimes', Library: 'Libraries', Infrastructure: 'Cloud & Infrastructure', Cloud: 'Cloud & Infrastructure', Database: 'Databases & Storage', Integration: 'APIs & Protocols', CLI: 'Development & CI/CD' };
  const rich = (p: any) => p?.rich_text?.map((t: any) => t.plain_text).join('') || '';
  for (const row of stack) {
    const p = row.properties;
    const name = p.Name.title[0].plain_text;
    const doc = await payload.create({ collection: 'technologies', overrideAccess: true, context: { skipPortfolioRevalidation: true }, data: {
      name, slug: row.id, category: categories[p.Category.select.name], iconKey: rich(p['Icon key']), _status: 'published',
    } });
    ids.set(name, doc.id);
  }
  for (const row of projects) {
    const p = row.properties;
    const preview = rich(p['Preview images']);
    const images = preview ? JSON.parse(preview) : [];
    let id: number | undefined;
    let imageIds: (string | null | undefined)[] = [];
    for (const locale of ['en', 'it'] as const) {
      const data: any = { title: p.Name.title[0].plain_text, slug: slugs[projects.indexOf(row)], experienceBranch: importedExperienceBranch(p.URL?.url), type: p.Type.select.name, year: String(p.Year.number),
        summary: rich(p[locale === 'it' ? 'Summary IT' : 'Summary']), publication: rich(p[locale === 'it' ? 'Publication IT' : 'Publication']),
        previewImages: images.map((image: any, index: number) => ({ id: imageIds[index], url: image.url, label: locale === 'it' ? image.labelIT : image.label })),
        previewUrls: rich(p['Preview URLs']).split('\n').filter(Boolean).map((url: string) => ({url})),
        technologies: (p.Tags.multi_select || []).flatMap((t: any) => ids.has(t.name) ? [{ technology: ids.get(t.name), importance: 'primary' }] : []), _status: 'published' };
      for (const [field, prop] of Object.entries({url:'URL',websiteUrl:'Website URL',paperUrl:'Paper URL',slidesUrl:'Slides URL',slidesPreviewUrl:'Slides preview URL'})) data[field] = p[prop]?.url || null;
      if (id) await payload.update({collection:'projects',id,locale,data,overrideAccess:true,context:{skipPortfolioRevalidation:true}});
      else {
        const created = await payload.create({collection:'projects',locale,data,overrideAccess:true,context:{skipPortfolioRevalidation:true}});
        id = created.id;
        imageIds = created.previewImages?.map(image => image.id) ?? [];
      }
    }
  }
  await writeFile(state, mode);
} finally { await payload.destroy(); }

// A malformed stored translation exercises the reader's unavailable state.
if (mode === 'error') {
  const database = new DatabaseSync(join(process.env.PAYLOAD_DATA_DIR!, '.payload-local.db'));
  try { database.exec("UPDATE projects_locales SET summary = '' WHERE _locale = 'it'"); }
  finally { database.close(); }
}
