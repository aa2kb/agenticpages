import { isRecord } from "./is-record.ts";

/** Lists the objects in a value read from JSON, and nothing when it is not a list. */
export function listRecords(value: unknown): readonly Readonly<Record<string, unknown>>[] {
  const items: readonly unknown[] = Array.isArray(value) ? value : [];
  return items.filter((item) => isRecord(item));
}
