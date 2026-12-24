import type { Payload } from "payload";

export type RepositorySuggestion = {
  repository: string;
  title: string;
  language?: string;
  year?: string;
  evidence: Record<string, unknown>;
};

export async function saveRepositorySuggestion(payload: Payload, suggestion: RepositorySuggestion) {
  const existing = await payload.find({
    collection: "repository-suggestions", where: { repository: { equals: suggestion.repository } },
    limit: 1, pagination: false, overrideAccess: true,
  });
  if (existing.docs.length) {
    const current = existing.docs[0];
    const unchanged = Object.entries(suggestion).every(([key, value]) => {
      const previous = (current as unknown as Record<string, unknown>)[key];
      return JSON.stringify(previous ?? null) === JSON.stringify(value ?? null);
    });
    if (unchanged) return current;
    // Editorial decisions survive repeated deliveries and scheduled discovery.
    return payload.update({ collection: "repository-suggestions", id: existing.docs[0].id,
      data: suggestion, overrideAccess: true });
  }
  return payload.create({ collection: "repository-suggestions", data: { ...suggestion, status: "pending" }, overrideAccess: true });
}

export async function fetchProjectInventoryFromPayload() {
  const [{ getPayload }, { default: config }] = await Promise.all([import("payload"), import("@payload-config")]);
  const payload = await getPayload({ config });
  const result = await payload.find({ collection: "projects", draft: true, limit: 0, pagination: false, depth: 0, overrideAccess: true });
  return result.docs.map((project) => ({ title: project.title, url: project.url || undefined }));
}
