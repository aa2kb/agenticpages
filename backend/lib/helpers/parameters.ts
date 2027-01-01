/** Number PostgreSQL placeholders in fixed SQL fragments. Bind values separately. */
export function parameters(query: string): string {
  let index = 0;
  return query.replaceAll("?", () => `$${++index}`);
}
