import type { TimestampColumn } from "./columns.ts";
import { epoch, now } from "./columns.ts";
/** Set the creation time on insert. */
export const createdAt = (): TimestampColumn<"created_at"> =>
  epoch("created_at").notNull().$defaultFn(now);
