const PREVIEW_ORIGIN = "https://previews.mstefan.dev";
const PREVIEW_PATH = /^\/website-previews\/[a-f0-9]{64}\/(?:en|it)-(?:desktop|mobile)\.png(?:\?capture=[a-f0-9]{64}(?:-work)?)?$/;

export function previewDownloadPath(value: string) {
  return PREVIEW_PATH.test(value) ? value : undefined;
}

export function imageDownloadUrl(value: string) {
  if (!value.startsWith(`${PREVIEW_ORIGIN}/`)) return value;
  const path = previewDownloadPath(value.slice(PREVIEW_ORIGIN.length));
  return path ? `/api/image-download?path=${encodeURIComponent(path)}` : value;
}

export const previewImageOrigin = PREVIEW_ORIGIN;
