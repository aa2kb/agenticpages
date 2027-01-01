import { z } from "@hono/zod-openapi";

/**
 * A shared schema (one with `.openapi("Name")`) or null. Use it instead of `.nullable()`, which makes the OpenAPI
 * generator either mark the shared schema itself as null everywhere, or describe a field that can never be null.
 */
export function orNull<Schema extends z.ZodType>(schema: Schema): z.ZodUnion<[Schema, z.ZodNull]> {
  return z.union([schema, z.null()]);
}
