/** Report the requested window and the number of available pages, including empty results. */
export const pageMeta = (
  total: number,
  page: number,
  limit: number,
): { total: number; page: number; limit: number; pages: number } => ({
  total,
  page,
  limit,
  pages: Math.max(1, Math.ceil(total / limit)),
});
