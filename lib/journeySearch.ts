function normalize(text: string) {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
}

export function journeySearchMatch(query: string, titles: string[], content: (string | null | undefined)[]) {
  const terms = normalize(query.trim()).split(/\s+/).filter(Boolean);
  if (!terms.length) return null;
  const heading = normalize(titles.join(" "));
  const fields = content.filter((field): field is string => Boolean(field));
  const searchable = normalize([heading, ...fields].join(" "));
  if (!terms.every(term => searchable.includes(term))) return null;
  const phrase = terms.join(" ");
  const score = titles.some(title => normalize(title) === phrase) ? 3
    : terms.every(term => heading.includes(term)) ? 2 : 1;
  const excerpt = fields.find(field => terms.some(term => normalize(field).includes(term)));
  if (!excerpt) return { score };
  const text = excerpt.replace(/\s+/g, " ").trim();
  const normalized = normalize(text);
  const first = Math.min(...terms.map(term => normalized.indexOf(term)).filter(index => index >= 0));
  const start = Math.max(0, first - 36);
  const end = Math.min(text.length, Math.max(first + 65, start + 110));
  return { score, excerpt: `${start ? "…" : ""}${text.slice(start, end)}${end < text.length ? "…" : ""}` };
}
