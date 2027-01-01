import { isRecord } from "../../helpers/is-record";
import type { SiteRecord } from "./site-record";

/** The site in an API answer: under `site`, or the answer itself. */
export function readSite(data: unknown): SiteRecord {
  if (!isRecord(data)) return {};
  return isRecord(data.site) ? data.site : data;
}
