const unescape = value => value.replace(/(?<!\\)\[([^\[\]]*)\]\(https?:[^)]*\)/g, '$1').replace(/\\([_\[\]{}*])/g, '$1');
const list = value => Array.isArray(value) ? value : value ? JSON.parse(unescape(value)) : [];
const text = value => typeof value === 'string' ? unescape(value).replace(/<br\s*\/?>/gi, '\n').trim() : '';

export function planPortfolioImport(source) {
  const { technologies, projects: mapping } = source.mapping ?? {};
  if (!Array.isArray(source.projects) || !Array.isArray(source.stack) || !Array.isArray(technologies) || !mapping) {
    throw new Error('Expected project and stack rows with a reviewed mapping.');
  }
  const known = new Set(technologies.map(tech => tech.name));
  if (known.size !== technologies.length || source.stack.some(row => !known.has(row.Name))) throw new Error('Unclassified or duplicate technology');
  if (new Set(source.projects.map(row => row.url)).size !== source.projects.length ||
      Object.keys(mapping).length !== source.projects.length) throw new Error('Unreviewed project inventory');
  for (const row of source.projects) {
    if (!Object.hasOwn(mapping, row.url)) throw new Error('Unreviewed project');
  }
  const rows = source.projects.filter(row => mapping[row.url] !== null);
  const projects = rows.map(row => {
    const { slug, experienceBranch, timelineDate, technologies } = mapping[row.url];
    if (!slug || !['Added', 'To Add'].includes(row.Status)) throw new Error('Invalid project status or slug');
    for (const link of technologies) if (!known.has(link.technology)) throw new Error('Missing technology');
    const en = { summary: text(row.Summary), shortSummary: text(row['Short summary']), publication: text(row.Publication), articleUrl: row['Article URL'] || null };
    const it = { summary: text(row['Summary IT']), shortSummary: text(row['Short summary IT']), publication: text(row['Publication IT']), articleUrl: row['Article URL IT'] || null };
    if (row.Status === 'Added' && (!en.summary || !it.summary)) throw new Error(`Missing published translation for ${row.Name}`);
    const images = list(row['Preview images']);
    return {
      sourceId: row.url, title: row.Name, slug, experienceBranch, type: row.Type || null,
      ...(timelineDate ? { timelineDate } : {}),
      year: row.Year == null ? null : String(row.Year), url: row['userDefined:URL'] || null,
      websiteUrl: row['Website URL'] || null, publicationUrl: row['Publication URL'] || null,
      paperUrl: row['Paper URL'] || null, slidesUrl: row['Slides URL'] || null, slidesPreviewUrl: row['Slides preview URL'] || null,
      previewUrls: text(row['Preview URLs']).split(/\r?\n/).filter(Boolean).map(url => ({ url })),
      images, technologies,
      copy: { en, it }, publish: row.Status === 'Added',
    };
  });
  for (const collection of [technologies, projects]) if (new Set(collection.map(doc => doc.slug)).size !== collection.length) throw new Error('Duplicate import slug.');
  if (!projects.some(project => project.publish) || !technologies.length) throw new Error('Empty publication');
  return { technologies, projects };
}
