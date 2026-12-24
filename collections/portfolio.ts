import type { Access, CollectionConfig, Field, TextField } from 'payload';
import { safelyObservePublication } from '../lib/publicationObservation';
import { PROJECT_TYPES } from '../lib/projectPublication';
import { conversationFor } from '../lib/conversations';
import { presentationPreviewUrl } from '../lib/powerPointPreview';
import { portfolioMediaFilename, isWorkVideo, websitePreviewTargets } from '../lib/websiteShowcase';
import { isStackIconSource, STACK_CATEGORY_ORDER } from '../lib/stack';

const authenticated: Access = ({ req }) => Boolean(req.user);
export const TECHNOLOGY_CATEGORIES = STACK_CATEGORY_ORDER;
export const TECHNOLOGY_DOMAINS = ['AI', 'Computer Vision', 'Frontend', 'Backend', 'Automation', 'DevOps', 'Mobile', 'Data Science'] as const;
const access = { read: authenticated, create: authenticated, update: authenticated, delete: authenticated, readVersions: authenticated };
const invalidate = async ({ context }: { context: Record<string, unknown> }) => {
  if (!context.skipPortfolioRevalidation) await safelyObservePublication({ kind: 'event' });
};
const identity: Field[] = [
  { name: 'slug', type: 'text', required: true, unique: true, index: true },
  { name: 'sourceId', type: 'text', unique: true, admin: { readOnly: true } },
];
const urlField = (name: string, localized = false): TextField => ({ name, type: 'text', localized,
  validate: (value: unknown) => {
    if (!value) return true;
    if (typeof value !== 'string') return 'Use an HTTPS URL.';
    if (name === 'slidesPreviewUrl' && presentationPreviewUrl(value)) return true;
    try { const url = new URL(value); return (url.protocol === 'https:' && !url.username && !url.password) || 'Use an HTTPS URL without credentials.'; }
    catch { return 'Use an HTTPS URL.'; }
  },
});
export const Technologies: CollectionConfig = {
  slug: 'technologies', labels: { singular: 'Technology', plural: 'Stack' }, access,
  admin: { useAsTitle: 'name', defaultColumns: ['name', 'category', 'proficiency'],
    livePreview: { url: ({ locale }) => `/${locale?.code === 'it' ? 'it' : 'en'}/about?preview=1&previewSource=portfolio` },
  },
  versions: { drafts: true, maxPerDoc: 20 },
  hooks: { afterChange: [invalidate], afterDelete: [invalidate], afterRead: [async ({ doc, req }) => {
    if (!req.user) return doc;
    const projects = await req.payload.find({ collection: 'projects', depth: 0, pagination: false,
      where: { and: [{ 'technologies.technology': { equals: doc.id } }, { _status: { equals: 'published' } }] },
      select: { title: true, year: true }, req,
    });
    doc.relatedProjects = projects.docs;
    const years = projects.docs.map(project => project.year).filter((year): year is string => typeof year === 'string' && /^\d{4}$/.test(year));
    doc.lastUsed = years.sort().at(-1) ?? null;
    return doc;
  }] },
  fields: [
    { name: 'name', type: 'text', required: true, unique: true }, ...identity,
    { name: 'category', type: 'select', required: true, options: [...TECHNOLOGY_CATEGORIES] },
    { name: 'iconKey', type: 'text', required: true, validate: (value: unknown) => typeof value === 'string' && isStackIconSource(value) ? true : 'Use a supported brand icon or approved asset URL.' },
    { name: 'proficiency', type: 'select', options: ['Novice', 'Intermediate', 'Proficient', 'Expert'] },
    urlField('websiteUrl'),
    { name: 'relatedProjects', type: 'json', virtual: true, admin: { readOnly: true } },
    { name: 'lastUsed', type: 'text', virtual: true, admin: { readOnly: true } },
    { name: 'aliases', type: 'array', fields: [{ name: 'value', type: 'text', required: true }] },
    { name: 'domains', type: 'select', hasMany: true, options: [...TECHNOLOGY_DOMAINS] },
  ],
};
export const Projects: CollectionConfig = {
  slug: 'projects', access,
  admin: { useAsTitle: 'title', defaultColumns: ['title', 'type', 'year', '_status'],
    livePreview: { url: ({ locale, data }) => `/${locale?.code === 'it' ? 'it' : 'en'}/about?preview=1&previewSource=portfolio&project=${encodeURIComponent(data.slug ?? '')}` },
  },
  versions: { drafts: true, maxPerDoc: 20 },
  hooks: { afterChange: [invalidate], afterDelete: [invalidate], beforeValidate: [({ data, originalDoc }) => {
    const project = { ...originalDoc, ...data };
    websitePreviewTargets({ websiteUrl: project.websiteUrl, previewUrls: project.previewUrls?.map((row: { url: string }) => row.url) });
    if (project.slidesPreviewUrl && (!project.slidesUrl || !presentationPreviewUrl(project.slidesPreviewUrl))) throw new Error('Presentation previews require a supported preview and slides URL.');
    const ids = project.technologies?.map((row: { technology: number | { id: number } }) => typeof row.technology === 'object' ? row.technology?.id : row.technology) ?? [];
    if (new Set(ids).size !== ids.length) throw new Error('Each technology can appear once per project.');
    const images = project.previewImages ?? [];
    if (images.length > 10 || new Set(images.map((row: { url: string }) => row.url)).size !== images.length) throw new Error('Use at most ten distinct preview images.');
    for (const image of images) {
      if (portfolioMediaFilename(image.url) || conversationFor(image.url) || isWorkVideo(image.url) || /^\/work-previews\/[a-z0-9-]+\.(png|svg|webp)$/.test(image.url)) continue;
      let url: URL;
      try { url = new URL(image.url); } catch { throw new Error('Unsupported preview image URL.'); }
      if (url.protocol !== 'https:' || url.username || url.password || url.port || !['raw.githubusercontent.com', 'previews.mstefan.dev'].includes(url.hostname)) throw new Error('Unsupported preview image host.');
    }
    return data;
  }] },
  fields: [
    { name: 'title', type: 'text', required: true }, ...identity,
    { name: 'type', type: 'select', options: [...PROJECT_TYPES] },
    {
      name: 'year', type: 'text',
      validate: (value: string | null | undefined, { data }: { data?: { _status?: string } }) => data?._status !== 'published' ||
        (typeof value === 'string' && /^\d{4}$/.test(value)) || 'Enter a four-digit year to publish.',
    },
    {
      name: 'timelineDate', type: 'text', admin: { placeholder: 'YYYY-MM-DD' },
      validate: (value: string | null | undefined) => {
        if (!value) return true;
        const day = new Date(value);
        return (/^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value)
          || 'Enter a calendar date in YYYY-MM-DD format.';
      },
    },
    { name: 'experienceBranch', type: 'text', admin: { description: 'Career branch name associated with this project.' } },
    { name: 'summary', type: 'textarea', localized: true, required: true },
    { name: 'shortSummary', type: 'textarea', localized: true },
    { name: 'publication', type: 'textarea', localized: true },
    ...['url', 'websiteUrl', 'publicationUrl', 'paperUrl', 'slidesUrl', 'slidesPreviewUrl'].map(name => urlField(name)),
    urlField('articleUrl', true),
    { name: 'previewUrls', type: 'array', fields: [{ ...urlField('url'), required: true }] },
    { name: 'previewImages', type: 'array', fields: [
      { name: 'url', type: 'text', required: true }, { name: 'label', type: 'text', localized: true, required: true },
    ] },
    { name: 'technologies', type: 'array', fields: [
      { name: 'technology', type: 'relationship', relationTo: 'technologies', required: true },
      { name: 'importance', type: 'select', options: ['primary', 'secondary'], required: true, defaultValue: 'primary' },
    ] },
  ],
};
