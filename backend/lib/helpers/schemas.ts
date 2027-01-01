import { z } from "@hono/zod-openapi";

import { pageMeta } from "./page-meta";

export { pageMeta } from "./page-meta";
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

export const UserSchema = z
  .object({
    id: z.string().openapi({ example: "us_a1b2c3d4e5f6g7h8" }),
    email: z.email(),
    firstName: z.string().nullable(),
    lastName: z.string().nullable(),
    profileImageUrl: z.string().nullable(),
    isAdmin: z
      .boolean()
      .openapi({ description: "Platform admin (runs the service). Workspace roles are separate." }),
    currentWorkspaceId: z
      .string()
      .nullable()
      .openapi({ description: "The workspace used when a request names `current`." }),
    createdAt: z.iso.datetime(),
  })
  .openapi("User");

export const OkSchema = z.object({ ok: z.literal(true) }).openapi("Ok");

export const PageQuery = z.object({
  page: z.coerce.number().int().min(1).default(1).openapi({ example: 1 }),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_PAGE_SIZE)
    .default(DEFAULT_PAGE_SIZE)
    .openapi({ example: 20 }),
});

/**
 * Paging for lists that used to return everything. With `page` or `limit` they page like every other list
 * (limit 1 to 100, default 20); without either they still return the whole list, so older clients keep working.
 */
export const OptionalPageQuery = z.object({
  page: z.coerce.number().int().min(1).optional().openapi({
    example: 1,
    description: "Page number, from 1. Leave out page and limit to get the whole list.",
  }),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_PAGE_SIZE)
    .optional()
    .openapi({ example: 20, description: "Items per page, 1 to 100 (default 20 when paging)." }),
});

/** The `page` and `limit` of a list request, as validated. */
export type PageWindow = { page?: number | undefined; limit?: number | undefined };

/** Slice a list on request and preserve the full result when paging is omitted. */
export function pageOf<T>(
  rows: T[],
  query: PageWindow,
): { items: T[]; page: ReturnType<typeof pageMeta> } {
  if (query.page === undefined && query.limit === undefined) {
    return { items: rows, page: pageMeta(rows.length, 1, Math.max(rows.length, 1)) };
  }
  const page = query.page ?? 1;
  const limit = query.limit ?? DEFAULT_PAGE_SIZE;
  return {
    items: rows.slice((page - 1) * limit, page * limit),
    page: pageMeta(rows.length, page, limit),
  };
}
export const PageMetaSchema = z
  .object({
    total: z.number().int(),
    page: z.number().int(),
    limit: z.number().int(),
    pages: z.number().int(),
  })
  .openapi("Page");
