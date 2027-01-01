import { eq } from "drizzle-orm";

import type { Domain } from "../../db/schema";
import { domains } from "../../db/schema";
import { prove } from "../hosting/ownership";
import type { DomainContext } from "./domain-context";
import { metaFromState } from "./domain-state";
import { dnsStatusFor, saasClient } from "./saas";

/** Re-reads one custom domain from Cloudflare and saves what changed. Returns the new row. */

export async function refreshCustom(ctx: DomainContext, row: Domain): Promise<Domain> {
  if (!row.cfHostnameId) return row;
  const state = await saasClient(ctx.env, ctx.fetch).get(row.cfHostnameId, row.sslStatus);
  let status = dnsStatusFor(state);
  if (
    status === "active" &&
    ctx.env.ROUTES &&
    ctx.env.PUBLISHED_SITES &&
    !(await prove(ctx.env, row, ctx.fetch))
  ) {
    status = "pending_dns";
  }
  const [updated] = await ctx.db
    .update(domains)
    .set({
      dnsStatus: status,
      sslStatus: state.sslStatus,
      verificationErrors: metaFromState(state),
      updatedAt: new Date(),
    })
    .where(eq(domains.id, row.id))
    .returning();
  return updated ?? row;
}
