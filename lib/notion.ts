import { conversationFor } from "@/lib/conversations";
import { presentationPreviewUrl } from "@/lib/powerPointPreview";
import { PROJECT_TYPES, type ProjectType } from "@/lib/projectPublication";
import { isWorkVideo, websitePreviewTargets } from "@/lib/websiteShowcase";
import { Client } from "@notionhq/client";

import type { Locale } from "@/lib/i18n/config";
import { isStackIconSource, type StackEntry } from "@/lib/stack";

export type LocalizedProjectCopy = {
  summary: string;
  shortSummary?: string;
  publication?: string;
};

export type NotionProject = {
  title: string;
  type?: ProjectType;
  copy: Record<Locale, LocalizedProjectCopy>;
  url?: string;
  websiteUrl?: string;
  previewUrls?: string[];
  previewImages?: { url: string; label: string; labelIT: string }[];
  publicationUrl?: string;
  articleUrl?: string;
  articleUrlIT?: string;
  paperUrl?: string;
  slidesUrl?: string;
  slidesPreviewUrl?: string;
  tags?: string[];
  year?: string;
  timelineDate?: string;
  language?: string;
  status: "Added";
};

export type NotionProjectInventory = {
  title?: string;
  url?: string;
  status?: string;
};

function getNotionClient(): Client | null {
  const token = process.env.NOTION_TOKEN;
  if (!token) return null;
  return new Client({ auth: token });
}

export async function fetchProjectsFromNotion(databaseId?: string): Promise<NotionProject[] | null> {
  const client = getNotionClient();
  const db = databaseId || process.env.NOTION_DATABASE_ID;
  if (!client || !db) return null;

  const pages: NotionProject[] = [];
  let cursor: string | undefined = undefined;

  do {
    const res = await client.databases.query({
      database_id: db,
      start_cursor: cursor,
      filter: {
        property: "Status",
        status: { equals: "Added" },
      },
    });

    pages.push(...parsePublicationProjectRows(res.results));

    cursor = res.has_more ? res.next_cursor ?? undefined : undefined;
  } while (cursor);

  return pages;
}

export async function fetchProjectInventoryFromNotion(databaseId?: string): Promise<NotionProjectInventory[] | null> {
  const client = getNotionClient();
  const db = databaseId || process.env.NOTION_DATABASE_ID;
  if (!client || !db) return null;

  const pages: NotionProjectInventory[] = [];
  let cursor: string | undefined;

  do {
    const res = await client.databases.query({
      database_id: db,
      start_cursor: cursor,
    });

    for (const page of res.results as any[]) {
      const project = parseNotionProjectInventoryPage(page);
      if (project) pages.push(project);
    }

    cursor = res.has_more ? res.next_cursor ?? undefined : undefined;
  } while (cursor);

  return pages;
}

export function parseNotionProjectPage(page: any): NotionProject | null {
  const properties = page?.properties;
  if (!properties || properties.Status?.status?.name !== "Added") return null;

  const title = richText(properties.Name?.title);
  const englishSummary = richText(properties.Summary?.rich_text);
  const italianSummary = richText(properties["Summary IT"]?.rich_text);
  if (!title || !englishSummary || !italianSummary) return null;

  const typeProperty = properties.Type;
  let projectType: ProjectType | undefined;
  if (typeProperty !== undefined) {
    if (!typeProperty || typeProperty.type !== "select") return null;
    if (typeProperty.select !== null) {
      const name = typeProperty.select?.name;
      if (!PROJECT_TYPES.includes(name)) return null;
      projectType = name;
    }
  }
  const englishShortSummary = richText(properties["Short summary"]?.rich_text);
  const italianShortSummary = richText(properties["Short summary IT"]?.rich_text);
  const tags = (properties.Tags?.multi_select ?? [])
    .map((tag: any) => typeof tag?.name === "string" ? tag.name.trim() : "")
    .filter(Boolean);
  const url = typeof properties.URL?.url === "string" ? properties.URL.url : undefined;
  const website = properties["Website URL"];
  if (website && (typeof website !== "object" || (website.type && website.type !== "url")
    || (website.url !== null && typeof website.url !== "string"))) return null;
  const websiteUrl = typeof website?.url === "string" ? website.url.trim() : undefined;
  const previewProperty = properties["Preview URLs"];
  if (previewProperty !== undefined && (!previewProperty || previewProperty.type !== "rich_text"
    || !Array.isArray(previewProperty.rich_text)
    || previewProperty.rich_text.some((item: any) => typeof item?.plain_text !== "string"))) return null;
  let previewUrls = richText(previewProperty?.rich_text).split(/\r?\n/).map(value => value.trim()).filter(Boolean);
  if (previewUrls.length) {
    try { previewUrls = websitePreviewTargets({ websiteUrl, previewUrls }).slice(1); } catch { return null; }
  }
  const imagesProperty = properties["Preview images"];
  let previewImages: NotionProject["previewImages"];
  if (imagesProperty !== undefined) {
    if (imagesProperty?.type !== "rich_text" || !Array.isArray(imagesProperty.rich_text)) return null;
    const value = richText(imagesProperty.rich_text);
    if (value) {
      try {
        const images = JSON.parse(value);
        if (!Array.isArray(images) || images.length > 10 || images.some(image => {
          if (!image || typeof image.url !== "string" || typeof image.label !== "string" || !image.label.trim()
            || typeof image.labelIT !== "string" || !image.labelIT.trim()) return true;
          if (conversationFor(image.url) || isWorkVideo(image.url) || /^\/work-previews\/[a-z0-9-]+\.(png|svg|webp)$/.test(image.url)) return false;
          const url = new URL(image.url);
          return url.protocol !== "https:" || Boolean(url.username || url.password || url.port)
            || !["raw.githubusercontent.com", "previews.mstefan.dev"].includes(url.hostname);
        })) return null;
        if (new Set(images.map(image => image.url)).size !== images.length) return null;
        previewImages = images;
      } catch { return null; }
    }
  }
  const resources: { paperUrl?: string; slidesUrl?: string; slidesPreviewUrl?: string; publicationUrl?: string; articleUrl?: string; articleUrlIT?: string } = {};
  for (const [property, key] of [["Paper URL", "paperUrl"], ["Slides URL", "slidesUrl"], ["Publication URL", "publicationUrl"], ["Article URL", "articleUrl"], ["Article URL IT", "articleUrlIT"]] as const) {
    const value = properties[property];
    if (!value || value.url === null) continue;
    if ((value.type && value.type !== "url") || typeof value.url !== "string") return null;
    if (!value.url.trim()) continue;
    try {
      const parsed = new URL(value.url.trim());
      if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
      resources[key] = parsed.href;
    } catch { return null; }
  }
  const slidesPreview = properties["Slides preview URL"];
  if (slidesPreview !== undefined) {
    if (!slidesPreview || slidesPreview.type !== "url" || (slidesPreview.url !== null && typeof slidesPreview.url !== "string")) return null;
    if (slidesPreview.url?.trim()) {
      const preview = presentationPreviewUrl(slidesPreview.url.trim());
      if (!preview || !resources.slidesUrl) return null;
      resources.slidesPreviewUrl = preview;
    }
  }
  for (const property of ["Publication", "Publication IT"]) {
    const value = properties[property];
    if (value === undefined) continue;
    if (!value || typeof value !== "object" || (value.type && value.type !== "rich_text") || !Array.isArray(value.rich_text)) return null;
  }
  const publication = richText(properties.Publication?.rich_text);
  const italianPublication = richText(properties["Publication IT"]?.rich_text);
  const language = typeof properties.Language?.multi_select?.[0]?.name === "string"
    ? properties.Language.multi_select[0].name
    : undefined;
  const year = typeof properties.Year?.number === "number" ? String(properties.Year.number) : undefined;
  const timelineDate = properties["Timeline date"]?.date?.start;

  return {
    title,
    ...(projectType ? { type: projectType } : {}),
    copy: {
      en: { summary: englishSummary, ...(publication ? { publication } : {}), ...(englishShortSummary ? { shortSummary: englishShortSummary } : {}) },
      it: { summary: italianSummary, ...(italianPublication ? { publication: italianPublication } : {}), ...(italianShortSummary ? { shortSummary: italianShortSummary } : {}) },
    },
    url,
    ...(websiteUrl ? { websiteUrl } : {}),
    ...(previewUrls.length ? { previewUrls } : {}),
    ...(previewImages?.length ? { previewImages } : {}),
    ...resources,
    tags: tags.length > 0 ? tags : undefined,
    language,
    year,
    ...(typeof timelineDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(timelineDate) && Number.isFinite(Date.parse(timelineDate)) ? { timelineDate } : {}),
    status: "Added",
  };
}

export function parsePublicationProjectRows(rows: readonly unknown[]): NotionProject[] {
  const projects: NotionProject[] = [];

  for (const row of rows) {
    const project = parseNotionProjectPage(row);
    if (!project) throw new Error("Invalid public project publication record");
    projects.push(project);
  }

  return projects;
}

export function parseNotionProjectInventoryPage(page: any): NotionProjectInventory | null {
  const properties = page?.properties;
  if (!properties) return null;

  const title = richText(properties.Name?.title);

  const url = typeof properties.URL?.url === "string" ? properties.URL.url : undefined;
  const status = typeof properties.Status?.status?.name === "string"
    ? properties.Status.status.name
    : undefined;

  return {
    ...(title ? { title } : {}),
    ...(url ? { url } : {}),
    ...(status ? { status } : {}),
  };
}

export async function fetchStackFromNotion(databaseId?: string): Promise<StackEntry[] | null> {
  const client = getNotionClient();
  const db = databaseId || process.env.NOTION_STACK_DATABASE_ID;
  if (!client || !db) return null;

  const entries: StackEntry[] = [];
  let cursor: string | undefined;

  do {
    const response = await client.databases.query({
      database_id: db,
      start_cursor: cursor,
      sorts: [{ property: "Name", direction: "ascending" }]
    });

    for (const page of response.results as any[]) {
      entries.push(parseStackPage(page));
    }

    cursor = response.has_more ? response.next_cursor ?? undefined : undefined;
  } while (cursor);

  assertUniqueStackEntries(entries);
  return entries;
}

export function parseStackPage(page: any): StackEntry {
  const properties = page.properties ?? {};
  const name = richText(properties.Name?.title);
  const iconKey = richText(properties["Icon key"]?.rich_text);
  const category = properties.Category?.select?.name as string | undefined;
  const pageId = page.id ?? "unknown";

  if (!name) throw new Error(`Invalid Stack row ${pageId}: Name is required`);
  if (!category) throw new Error(`Invalid Stack row ${pageId}: Category is required`);
  if (!isStackIconSource(iconKey)) {
    throw new Error(`Invalid Stack row ${pageId}: Icon key must use collection:icon format or an approved Notion asset URL`);
  }

  return {
    name,
    iconKey,
    category,
    proficiency: properties.Proficiency?.select?.name ?? undefined
  };
}

export async function upsertNotionProject(params: {
  databaseId?: string;
  title: string;
  url?: string;
  summary?: string;
  tags?: string[];
  language?: string;
  year?: number | string;
  status?: "To Add" | "Added" | "Removed";
}): Promise<void> {
  const client = getNotionClient();
  const db = params.databaseId || process.env.NOTION_DATABASE_ID;
  if (!client || !db) return;

  // Try to find an existing page by URL or Title
  const query = await client.databases.query({
    database_id: db,
    filter: {
      or: [
        params.url ? { property: "URL", url: { equals: params.url } } : undefined,
        { property: "Name", title: { equals: params.title } },
      ].filter(Boolean) as any,
    },
    page_size: 1,
  });

  const properties: any = {
    Name: { title: [{ type: "text", text: { content: params.title } }] },
  };
  if (params.url) properties.URL = { url: params.url };
  if (params.summary) properties.Summary = { rich_text: [{ type: "text", text: { content: params.summary } }] };
  if (params.tags) properties.Tags = { multi_select: params.tags.map((t) => ({ name: t })) };
  if (params.language) properties.Language = { multi_select: [{ name: params.language }] };
  if (params.year) properties.Year = { number: Number(params.year) };
  if (params.status) properties.Status = { status: { name: params.status } };

  if (query.results.length > 0) {
    await client.pages.update({
      page_id: query.results[0].id,
      properties,
    });
  } else {
    await client.pages.create({
      parent: { database_id: db },
      properties,
    });
  }
}

function richText(items: any[] | undefined) {
  return (items ?? []).map((item) => item.plain_text).join("").trim();
}

export function assertUniqueStackEntries(entries: StackEntry[]) {
  const names = new Set<string>();
  const iconKeys = new Set<string>();

  for (const entry of entries) {
    const name = entry.name.toLowerCase();
    const iconKey = entry.iconKey.toLowerCase();
    if (names.has(name)) throw new Error(`Invalid Stack data: duplicate name ${entry.name}`);
    if (iconKeys.has(iconKey)) throw new Error(`Invalid Stack data: duplicate Icon key ${entry.iconKey}`);
    names.add(name);
    iconKeys.add(iconKey);
  }
}
