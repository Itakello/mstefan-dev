import { readFile, mkdir, access } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { planPortfolioImport } from './import-portfolio-plan.mjs';

export async function importPortfolio(payload, plan, mediaDir) {
  const ids = new Map();
  async function upsert(collection, data, locale) {
    const existing = await payload.find({ collection, where: { slug: { equals: data.slug } }, limit: 1, draft: true, overrideAccess: true, context: { skipPortfolioRevalidation: true } });
    const current = existing.docs[0];
    if (current && (current.sourceId ?? null) !== (data.sourceId ?? null)) {
      throw new Error(`Refusing to overwrite an unrelated ${collection} record for ${data.slug}`);
    }
    const options = { collection, data, locale, draft: data._status === 'draft', overrideAccess: true, context: { skipPortfolioRevalidation: true } };
    return current ? payload.update({ ...options, id: current.id }) : payload.create(options);
  }
  for (const technology of plan.technologies) {
    if (!technology.iconKey) throw new Error(`Missing artwork for ${technology.name}`);
    const doc = await upsert('technologies', { ...technology, _status: 'published' }, 'en');
    if (doc._status !== 'published') throw new Error(`Technology was not published: ${technology.name}`);
    ids.set(technology.name, doc.id);
  }
  for (const project of plan.projects) {
    const { images, technologies, copy, publish, ...data } = project;
    const gallery = structuredClone(images);
    for (const image of gallery) {
      if (!/^\/work-previews\/[a-z0-9-]+\.png$/.test(image.url)) continue;
      if (await access(path.join('public', image.url)).then(() => true, () => false)) continue;
      const filename = path.basename(image.url);
      const filePath = path.join(mediaDir, filename);
      const uploaded = await payload.find({ collection: 'media', where: { filename: { equals: filename } }, limit: 1 });
      if (!uploaded.docs.length) {
        const media = await payload.create({ collection: 'media', data: {}, filePath });
        if (media.filename !== filename) throw new Error('Unexpected uploaded filename');
      } else {
        const existing = await readFile(path.join(process.env.PAYLOAD_DATA_DIR, '.payload-media', filename));
        if (!existing.equals(await readFile(filePath))) throw new Error('Conflicting media file');
      }
      image.url = '/api/media/file/' + filename;
    }
    let doc;
    for (const locale of ['en', 'it']) doc = await upsert('projects', {
      ...data, ...copy[locale], _status: 'draft',
      previewImages: gallery.map((image, index) => ({ ...(doc?.previewImages?.[index]?.id ? { id: doc.previewImages[index].id } : {}), url: image.url, label: locale === 'it' ? image.labelIT : image.label })),
      technologies: technologies.map(row => ({ ...row, technology: ids.get(row.technology) })),
    }, locale);
    if (publish) for (const locale of ['en', 'it']) await payload.update({ collection: 'projects', id: doc.id, data: { _status: 'published' }, locale, overrideAccess: true, context: { skipPortfolioRevalidation: true } });
  }
  return { projects: plan.projects.length, technologies: plan.technologies.length };
}

async function main() {
  const [filename, flag] = process.argv.slice(2);
  if (!filename || (flag && flag !== '--apply')) throw new Error('Usage: node --import tsx scripts/import-portfolio.mjs source.json [--apply]');
  const plan = planPortfolioImport(JSON.parse(await readFile(filename, 'utf8')));
  if (flag !== '--apply') { console.log(JSON.stringify(plan, null, 2)); return; }
  if (!process.env.PAYLOAD_DATA_DIR || !path.isAbsolute(process.env.PAYLOAD_DATA_DIR)) throw new Error('Set an absolute PAYLOAD_DATA_DIR for the backed-up target database.');
  await mkdir(process.env.PAYLOAD_DATA_DIR, { recursive: true });
  const { getPayload } = await import('payload');
  const { default: config } = await import('../payload.config.ts');
  const payload = await getPayload({ config });
  try { console.log(JSON.stringify(await importPortfolio(payload, plan, path.resolve(path.dirname(filename), 'media')))); }
  finally { await payload.destroy(); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main();
