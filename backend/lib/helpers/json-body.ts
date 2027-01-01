import type { z } from "@hono/zod-openapi";
/** Describe a JSON request body and whether clients can omit it. */
export const jsonBody = <T extends z.ZodType>(
  schema: T,
  presence: "required" | "optional" = "required",
): { content: { "application/json": { schema: T } }; required: boolean } => ({
  content: { "application/json": { schema } },
  required: presence === "required",
});
