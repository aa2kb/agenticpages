import type { TimestampColumn } from "./columns.ts";
import { epoch, now } from "./columns.ts";
/** Set the timestamp on insert and on every update. */
export const updatedAt = (): TimestampColumn<"updated_at"> =>
  epoch("updated_at").notNull().$defaultFn(now).$onUpdateFn(now);
