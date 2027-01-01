/** The API address of a site. */
export function sitePath(id: string): string {
  return `/api/sites/${encodeURIComponent(id)}`;
}
