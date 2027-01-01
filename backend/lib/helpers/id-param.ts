import { z } from "@hono/zod-openapi";
/** `{ id }` style params. */
export const idParam = (name: string, example = "st_abc123"): z.ZodString =>
  z
    .string()
    .max(64)
    .openapi({ param: { name, in: "path" }, example });
