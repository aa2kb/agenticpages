import { eq } from "drizzle-orm";

import { domains } from "../../db/schema";
import { notFound } from "../helpers/errors";
import type { DomainContext } from "./domain-context";
import { getDomain } from "./get-domain";
import { saasClient } from "./saas";

/** Removes a domain from a site. A custom hostname is released at Cloudflare first. */
export async function removeDomain(
  ctx: DomainContext,
  siteId: string,
  domainId: string,
): Promise<void> {
  const { db, env } = ctx;
  const row = await getDomain(db, domainId);
  if (!row || row.siteId !== siteId || row.deletedByUser) throw notFound("No such domain");
  if (env.ROUTES && env.PUBLISHED_SITES && row.type === "custom") {
    // Preserve the old claim. A failed provider removal stays blocked and can be retried.
    await env.DB.query(
      "INSERT INTO retired_hosts(host,site_id,domain_id,retired_at) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
      [row.hostname, siteId, domainId, Date.now()],
    );
  }
  if (row.cfHostnameId) await saasClient(env, ctx.fetch).remove(row.cfHostnameId);
  await db.delete(domains).where(eq(domains.id, row.id));
}
