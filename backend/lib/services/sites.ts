import { and, eq } from "drizzle-orm";
import type { Context } from "hono";
import { sites, type Site } from "../../db/schema";
import { notFound } from "../helpers/errors";
import type { AppEnv, Bindings } from "../types";

/** The site's address on the platform domain, e.g. `docs.agenticpages.dev`. */
export const siteHost = (env: Pick<Bindings, "BASE_DOMAIN">, site: Pick<Site, "subdomain">) => `${site.subdomain}.${env.BASE_DOMAIN}`;
export const siteUrl = (env: Pick<Bindings, "BASE_DOMAIN">, site: Pick<Site, "subdomain">) => `https://${siteHost(env, site)}`;

/**
 * The site when the caller owns it (or is an admin). Anyone else gets the same 404 as a missing site,
 * so ids can't be probed. Soft-deleted sites are treated as missing.
 */
export async function requireSiteAccess(c: Context<AppEnv>, id: string): Promise<Site> {
  const user = c.get("user");
  const [site] = await c
    .get("db")
    .select()
    .from(sites)
    .where(and(eq(sites.id, id), eq(sites.status, "active")))
    .limit(1);
  if (!site || (site.ownerId !== user.id && !user.isAdmin)) throw notFound("No such site");
  return site;
}

/** R2 key of a file's bytes. Content-addressed, shared by every version of the site that has the same file. */
export const blobKey = (siteId: string, sha256: string) => `s/${siteId}/${sha256}`;
