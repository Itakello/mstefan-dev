import type { CollectionConfig } from "payload";

const authenticated = ({ req }: { req: { user?: unknown } }) => Boolean(req.user);

export const repositorySuggestions: CollectionConfig = {
  slug: "repository-suggestions",
  admin: { useAsTitle: "title", group: "Portfolio" },
  access: { read: authenticated, create: authenticated, update: authenticated, delete: authenticated },
  fields: [
    { name: "repository", type: "text", required: true, unique: true },
    { name: "title", type: "text", required: true },
    { name: "language", type: "text" },
    { name: "year", type: "text" },
    { name: "status", type: "select", required: true, defaultValue: "pending", options: ["pending", "dismissed", "reviewed"] },
    { name: "evidence", type: "json", required: true },
  ],
};
