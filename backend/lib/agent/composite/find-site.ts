import { isRecord } from "../../helpers/is-record";
import type { ApiCall } from "../tool-types";
import { listRecords } from "./list-records";
import { readSite } from "./read-site";
import { requestData } from "./request-data";
import { sitePath } from "./site-path";
import type { SiteRecord } from "./site-record";
import { stopTool } from "./stop-tool";

/** What a caller says about the site that it means. */
type SiteReference = { readonly reference: string; readonly workspace: unknown };

const MAX_PAGES = 20;
const PAGE_SIZE = 100;
const CONFLICT = 409;

const hasText = (value: unknown, wanted: string): boolean =>
  typeof value === "string" && value.toLowerCase() === wanted;

const countPages = (data: unknown): number =>
  isRecord(data) && isRecord(data.page) ? Number(data.page.pages ?? 1) : 1;

/** The only site with this name, if there is one. An address is unique, but a name is not. */
function onlySite(named: readonly SiteRecord[], name: string): SiteRecord | null {
  const [site = null, ...others] = named;
  if (others.length === 0) return site;
  const ids = named.map(({ id, subdomain }) => `${String(id)} (${String(subdomain)})`);
  return stopTool(
    "ambiguous_name",
    `More than one site is named "${name}": ${ids.join(", ")}. Pass the id`,
    CONFLICT,
  );
}

/** Finds a site. An id is used as it is; an address label or a name is looked up in the caller's own sites. */
export async function findSite(
  call: ApiCall,
  { reference, workspace }: SiteReference,
): Promise<SiteRecord | null> {
  if (reference.startsWith("st_")) {
    return readSite(await requestData(call, { method: "GET", path: sitePath(reference) }));
  }
  const wanted = reference.trim().toLowerCase();
  const named: SiteRecord[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const query = { page, limit: PAGE_SIZE, workspace };
    // The pages are read one by one, because most callers have only one.
    const data = await requestData(call, { method: "GET", path: "/api/sites", query });
    const sites = listRecords(data, "sites");
    const site = sites.find(({ subdomain }) => hasText(subdomain, wanted));
    if (site !== undefined) return site;
    named.push(...sites.filter(({ name }) => hasText(name, wanted)));
    if (page >= countPages(data)) break;
  }
  return onlySite(named, reference);
}
