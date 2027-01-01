import { isRecord } from "../../helpers/is-record";
import type { SiteRecord } from "./site-record";

/** The list in an API answer: under this name, or the answer itself. */
export function listRecords(data: unknown, name: string): SiteRecord[] {
  const found = isRecord(data) ? data[name] : data;
  const items: unknown[] = Array.isArray(found) ? found : [];
  return items.filter((item) => isRecord(item));
}
