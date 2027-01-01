import { eq } from "drizzle-orm";

import type { Domain } from "../../db/schema";
import { domains } from "../../db/schema";
import type { DomainContext } from "./domain-context";
import { listSiteDomains } from "./list-site-domains";
import { refreshCustom } from "./refresh-custom";

/** The "check now" button: moves what can move, then returns the site's domains. */
export async function verifySiteDomains(ctx: DomainContext, siteId: string): Promise<Domain[]> {
  const rows = await listSiteDomains(ctx.db, siteId);
  const out: Domain[] = [];
  for (const row of rows) {
    if (row.approvalStatus !== "approved") out.push(row); // left from the old approval step: nothing to check
    else if (row.type === "organization" && row.dnsStatus !== "active") {
      const [updatedDomain] = await ctx.db
        .update(domains)
        .set({ dnsStatus: "active", updatedAt: new Date() })
        .where(eq(domains.id, row.id))
        .returning();
      out.push(updatedDomain ?? row);
    } else if (row.type === "custom" && row.dnsStatus !== "active") {
      out.push(await refreshCustom(ctx, row));
    } else out.push(row);
  }
  return out;
}
