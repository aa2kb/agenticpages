import { and, eq, isNull } from "drizzle-orm";

import type { Site } from "../../db/schema";
import { domains, sites } from "../../db/schema";
import type { Db } from "../helpers/db";
import { isReservedHost } from "../helpers/reserved";
import { hasVerifiedCertificate } from "../services/domains";
import type { UserHost } from "./delivery";
/** The site this host belongs to, or null. */

export async function resolveSite(db: Db, host: UserHost, hostname: string): Promise<Site | null> {
  if (host.kind === "site") {
    if (isReservedHost(host.label)) return null;
    const [site] = await db
      .select()
      .from(sites)
      .where(
        and(eq(sites.subdomain, host.label), eq(sites.status, "active"), isNull(sites.archivedAt)),
      )
      .limit(1);
    if (site) return site;
  }
  const [row] = await db
    .select({
      site: sites,
      sslStatus: domains.sslStatus,
      verificationErrors: domains.verificationErrors,
    })
    .from(domains)
    .innerJoin(sites, eq(sites.id, domains.siteId))
    .where(
      and(
        eq(domains.hostname, hostname),
        eq(domains.dnsStatus, "active"),
        eq(domains.approvalStatus, "approved"), // rows left from the old approval step stay unserved
        eq(domains.deletedByUser, false),
        eq(sites.status, "active"),
        isNull(sites.archivedAt),
      ),
    )
    .limit(1);
  if (row && host.kind === "custom" && !hasVerifiedCertificate(row)) return null;
  return row?.site ?? null;
}
