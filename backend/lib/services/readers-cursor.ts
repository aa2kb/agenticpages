import { z } from "zod";

/** Where the next page of a page's readers starts. It is encrypted, because it holds an email address. */
export const readersCursor = z.object({
  t: z.literal("site-readers"),
  site: z.string(),
  editor: z.string(),
  lastAt: z.iso.datetime(),
  email: z.string(),
  expires: z.number(),
});

export type ReadersCursor = z.infer<typeof readersCursor>;
