// Text search for lists: case- and accent-insensitive substring match on every whitespace-separated term.
// Same rules as the dashboard's web/src/lib/search.ts; keep the two in sync.

// Lowercase without diacritics, so "Café" matches "cafe".
export const foldText = (text: string): string =>
  text.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase();

// True when every term of `query` appears in at least one of `fields`. An empty query matches everything.
export const matchesQuery = (query: string, ...fields: (string | undefined)[]): boolean => {
  const terms = foldText(query).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const haystack = fields.filter((field): field is string => !!field).map(foldText).join("\n");
  return terms.every((term) => haystack.includes(term));
};
