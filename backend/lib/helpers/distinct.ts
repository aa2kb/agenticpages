/** Each text once, without the empty and missing ones. */
export function distinct(texts: Iterable<string | null | undefined>): string[] {
  const found = new Set<string>();
  for (const text of texts) {
    if (text !== undefined && text !== null && text !== "") found.add(text);
  }
  return [...found];
}
