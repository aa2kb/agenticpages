import { eq, sql } from "drizzle-orm";

import type { Domain, Site, User } from "../../db/schema";
import { domains, sites } from "../../db/schema";
import { conflict } from "../helpers/errors";
import { newId } from "../helpers/ids";
import { requireRow } from "../helpers/require-row";
import type { DomainContext } from "./domain-context";
import { metaFromState } from "./domain-state";
import { getDomain } from "./get-domain";
import { resolveRequest } from "./resolve-request";
import type { DomainInput } from "./resolve-request";
import type { SaasState } from "./saas";
import { dnsRecordExists, dnsStatusFor, saasClient } from "./saas";

async function assertHostFree(
  ctx: DomainContext,
  hostname: string,
  type: "organization" | "custom",
): Promise<Domain | undefined> {
  const { db, env } = ctx;
  const [existing] = await db.select().from(domains).where(eq(domains.hostname, hostname)).limit(1);
  if (existing && existing.approvalStatus !== "rejected" && !existing.deletedByUser) {
    throw conflict("That address is already in use", "domain_taken");
  }
  if (type === "organization") {
    const label = hostname.slice(0, hostname.length - env.BASE_DOMAIN.length - 1);
    const [site] = await db
      .select({ id: sites.id })
      .from(sites)
      .where(eq(sites.subdomain, label))
      .limit(1);
    if (site) throw conflict("That name is already in use", "domain_taken");
    if (await dnsRecordExists(env, hostname, ctx.fetch)) {
      throw conflict("That name is already in use", "domain_taken");
    }
  }
  return existing;
}

async function configureHostname(
  ctx: DomainContext,
  id: string,
  hostname: string,
): Promise<Domain> {
  const { env, db } = ctx;
  let state: SaasState;
  try {
    state = await saasClient(env, ctx.fetch).create(hostname);
  } catch (error) {
    await db.delete(domains).where(eq(domains.id, id));
    throw error;
  }
  const [row] = await db
    .update(domains)
    .set({
      cfHostnameId: state.id,
      sslStatus: state.sslStatus,
      dnsStatus: env.ROUTES && env.PUBLISHED_SITES ? "pending_dns" : dnsStatusFor(state),
      verificationErrors: metaFromState(state),
    })
    .where(eq(domains.id, id))
    .returning();
  if (!row) {
    await saasClient(env, ctx.fetch).remove(state.id);
    throw conflict("The domain was removed while connecting", "domain_removed");
  }
  return row;
}

/** Reserve the requested hostname and configure its verification. */
export async function addDomain(
  ctx: DomainContext,
  site: Site,

  { user, input }: { user: User; input: DomainInput },
): Promise<Domain> {
  const { db, env } = ctx;
  const target = resolveRequest(env, input);
  if (
    env.ROUTES &&
    env.PUBLISHED_SITES &&
    (await env.DB.query("SELECT 1 FROM retired_hosts WHERE host=$1", [target.hostname]).then(
      (found) => found.rows.length > 0,
    ))
  ) {
    throw conflict("This address is waiting for a verified handover", "domain_reverification");
  }
  const stale = await assertHostFree(ctx, target.hostname, target.type);

  if (stale) throw conflict("This address needs a fresh ownership check", "domain_reverification");
  const id = newId("dm");
  const now = Date.now();
  // Serialize slot reservations for this site, including requests for different hostnames.
  const inserted = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT id FROM sites WHERE id=${site.id} FOR UPDATE`);
    return tx.execute(sql`INSERT INTO domains
      (id,site_id,hostname,subdomain,domain,type,dns_status,approval_status,requested_by,approved_by,approved_at,created_at,updated_at)
      SELECT ${id},${site.id},${target.hostname},${target.subdomain},${target.domain},${target.type},
        ${target.type === "custom" ? "pending_dns" : "active"},'approved',${user.id},${user.id},${now},${now},${now}
      WHERE NOT EXISTS (SELECT 1 FROM workspaces WHERE workspace_subdomain=${target.type === "organization" ? target.subdomain : ""})
      AND NOT EXISTS (SELECT 1 FROM sites WHERE subdomain=${target.type === "organization" ? target.subdomain : ""})
      AND NOT EXISTS (SELECT 1 FROM domains WHERE site_id=${site.id} AND type=${target.type} AND deleted_by_user=0 AND approval_status!='rejected')
      ON CONFLICT DO NOTHING`);
  });
  if ((inserted.rowCount ?? 0) === 0) {
    throw conflict(
      "Only one custom domain is allowed per site or this address is taken",
      "domain_limit",
    );
  }

  if (target.type === "custom") return configureHostname(ctx, id, target.hostname);
  return requireRow(await getDomain(db, id));
}
