function normalize(text: string) {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
}

export function matchesJourneySearch(query: string, fields: (string | null | undefined)[]) {
  const terms = normalize(query.trim()).split(/\s+/).filter(Boolean);
  const searchable = normalize(fields.filter(Boolean).join(" "));
  return terms.every(term => searchable.includes(term));
}
