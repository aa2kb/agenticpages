import { and, asc, eq, inArray, sql } from "drizzle-orm";

import { domains } from "../../db/schema";
import type { DomainContext } from "./domain-context";
import { refreshCustom } from "./refresh-custom";

/** How many domains one cron run checks. The next run takes the rest. */
const CERT_BATCH = 50;

export type CertRun = { processed: number; activated: number; failed: number; errors: string[] };

/** Cron: checks custom domains that are not active yet, oldest check first. */
export async function processPendingCerts(ctx: DomainContext): Promise<CertRun> {
  const rows = await ctx.db
    .select()
    .from(domains)
    .where(
      and(
        eq(domains.type, "custom"),
        eq(domains.approvalStatus, "approved"),
        inArray(domains.dnsStatus, ["pending_dns", "pending_cert"]),
        sql`${domains.cfHostnameId} is not null`,
      ),
    )
    .orderBy(asc(domains.updatedAt))
    .limit(CERT_BATCH);
  const run: CertRun = { processed: 0, activated: 0, failed: 0, errors: [] };
  for (const row of rows) {
    run.processed++;
    try {
      const next = await refreshCustom(ctx, row);
      if (next.dnsStatus === "active") run.activated++;
      if (next.dnsStatus === "failed") run.failed++;
    } catch (error) {
      // A missing token fails every row the same way: stop and let the caller see it.
      if (error instanceof Error && "status" in error && error.status === 503) {
        throw error;
      }
      run.errors.push(
        `${row.hostname}: ${error instanceof Error ? error.message : "check failed"}`,
      );
    }
  }
  return run;
}
