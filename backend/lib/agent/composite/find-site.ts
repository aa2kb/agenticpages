import { isRecord } from "../../helpers/is-record";
import type { ApiCall } from "../tool-types";
import { listRecords } from "./list-records";
import { readSite } from "./read-site";
import { requestData } from "./request-data";
import { sitePath } from "./site-path";
import type { SiteRecord } from "./site-record";

const MAX_PAGES = 20;
const PAGE_SIZE = 100;

const hasText = (value: unknown, wanted: string): boolean =>
  typeof value === "string" && value.toLowerCase() === wanted;

const countPages = (data: unknown): number =>
  isRecord(data) && isRecord(data.page) ? Number(data.page.pages ?? 1) : 1;

/** Finds a site. An id is used as it is; a name or address label is looked up in the caller's own sites. */
export async function findSite(call: ApiCall, reference: string): Promise<SiteRecord | null> {
  if (reference.startsWith("st_")) {
    return readSite(await requestData(call, { method: "GET", path: sitePath(reference) }));
  }
  const wanted = reference.trim().toLowerCase();
  for (let page = 1; page <= MAX_PAGES; page++) {
    const query = { page, limit: PAGE_SIZE };
    // The pages are read one by one, because most callers have only one.
    const data = await requestData(call, { method: "GET", path: "/api/sites", query });
    const site = listRecords(data, "sites").find(
      ({ name, subdomain }) => hasText(subdomain, wanted) || hasText(name, wanted),
    );
    if (site !== undefined) return site;
    if (page >= countPages(data)) break;
  }
  return null;
}
