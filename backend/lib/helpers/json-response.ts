import type { z } from "@hono/zod-openapi";
/** Describe the JSON schema returned for an HTTP status. */
export const jsonResponse = <T extends z.ZodType>(
  schema: T,
  description = "OK",
): { content: { "application/json": { schema: T } }; description: string } => ({
  content: { "application/json": { schema } },
  description,
});
