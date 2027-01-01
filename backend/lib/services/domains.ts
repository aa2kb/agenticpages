import { and, asc, eq, inArray, sql } from "drizzle-orm";

import { domains, sites } from "../../db/schema";
import type { Domain, Site, User } from "../../db/schema";
import type { Db } from "../helpers/db";
import { badRequest, conflict, notFound } from "../helpers/errors";
import { newId } from "../helpers/ids";
import { parseJson } from "../helpers/parse-json";
import { reservedExtra, siteNameProblem } from "../helpers/reserved";
/**
 * A site's extra addresses. Teams manage their own pages, so a request is live at once: there is no approval step.
 * - organization: a name under the platform domain (`docs.agenticpages.dev`). Active as soon as it is added.
 * - custom: the customer's own domain (`docs.example.com`). Needs a certificate from Cloudflare for SaaS, so it walks
 *   pending_dns -> pending_cert -> active, and goes live once the user has made the DNS change.
 * New rows are saved as `approved`. Rows left `pending_approval` (or `rejected`) by the old approval step are never
 * served or checked; their owner can remove them.
 */
import { challenge, prove } from "../hosting/ownership";
import type { Bindings } from "../types";
import { dnsRecordExists, dnsStatusFor, saasClient } from "./saas";
import type { DnsRecord, SaasState } from "./saas";

export const MAX_DOMAINS_PER_SITE = 1;
/** How many domains one cron run checks. The next run takes the rest. */
const CERT_BATCH = 50;

type Fetch = typeof fetch;
export type DomainContext = { env: Bindings; db: Db; fetch?: Fetch };

/** What we keep in `domains.verification_errors`: the text column holds a small JSON document. */
type Meta = { errors: string[]; records: DnsRecord[] };
const parseMeta = (raw: string | null): Meta => {
  if (!raw) return { errors: [], records: [] };
  const meta = parseJson(raw) as Partial<Meta> | null | undefined;
  if (meta === undefined || meta === null) return { errors: [raw], records: [] };
  return {
    errors: Array.isArray(meta.errors) ? meta.errors : [],
    records: Array.isArray(meta.records) ? meta.records : [],
  };
};
const metaFromState = (s: SaasState): string =>
  JSON.stringify({ errors: s.errors, records: s.records } satisfies Meta);

/** Apply the same certificate and verification checks when linking and serving. */
export function hasVerifiedCertificate(domain: Pick<Domain, "sslStatus" | "verificationErrors">) {
  return domain.sslStatus === "active" && parseMeta(domain.verificationErrors).errors.length === 0;
}

export const availableDomains = (env: Pick<Bindings, "BASE_DOMAIN" | "WORKSPACE_VIEWER">) =>
  env.WORKSPACE_VIEWER === "1" ? [] : [env.BASE_DOMAIN];

export function domainView(
  env: Pick<Bindings, "SAAS_CNAME_TARGET" | "ROUTES" | "PUBLISHED_SITES">,
  d: Domain,
) {
  const meta = parseMeta(d.verificationErrors);
  const dnsRecords: DnsRecord[] =
    d.type === "custom"
      ? [{ type: "CNAME", name: d.hostname, value: env.SAAS_CNAME_TARGET }, ...meta.records]
      : [];
  if (env.ROUTES && env.PUBLISHED_SITES && d.type === "custom") dnsRecords.push(challenge(d));
  return {
    id: d.id,
    siteId: d.siteId,
    hostname: d.hostname,
    subdomain: d.subdomain,
    domain: d.domain,
    type: d.type,
    dnsStatus: d.dnsStatus,
    approvalStatus: d.approvalStatus,
    requestedBy: d.requestedBy,
    approvedBy: d.approvedBy,
    approvedAt: d.approvedAt ? d.approvedAt.toISOString() : null,
    deletedByUser: d.deletedByUser,
    sslStatus: d.sslStatus,
    dnsRecords,
    verificationErrors: meta.errors,
    createdAt: d.createdAt.toISOString(),
  };
}

export type DomainInput = {
  name?: string | undefined;
  domain?: string | undefined;
  fqdn?: string | undefined;
};

const HOST_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/** A valid public host name, lower-cased, or a 400. */
export function parseFqdn(raw: string): { hostname: string; subdomain: string; domain: string } {
  const name = raw.trim();
  if (/\p{Cc}/u.test(raw) || !name || /[\s\\/?#@:*%]/u.test(name) || name.endsWith(".")) {
    throw badRequest("Enter a hostname only", "invalid_domain");
  }
  let hostname: string;
  try {
    hostname = new URL(`https://${name}`).hostname;
  } catch {
    throw badRequest("Invalid hostname", "invalid_domain");
  }
  if (hostname.length > 253) throw badRequest("That domain name is too long", "invalid_domain");
  const labels = hostname.split(".");
  if (labels.length < 2 || !labels.every((l) => HOST_LABEL.test(l))) {
    throw badRequest("Enter a domain like docs.example.com", "invalid_domain");
  }
  if (/^\d+$/.test(labels[labels.length - 1]!)) {
    throw badRequest("Use a domain name, not an IP address", "invalid_domain");
  }
  if (labels[labels.length - 1]!.length < 2) {
    throw badRequest("Enter a domain like docs.example.com", "invalid_domain");
  }
  // example.com has no sub-label: keep the whole name as the parent.
  if (labels.length === 2) return { hostname, subdomain: "@", domain: hostname };
  return { hostname, subdomain: labels[0]!, domain: labels.slice(1).join(".") };
}

const under = (hostname: string, base: string) =>
  hostname === base || hostname.endsWith(`.${base.toLowerCase()}`);

/** Works out which host a request asks for, and what kind it is. Throws 400 when the input is not usable. */
export function resolveRequest(env: Bindings, input: DomainInput) {
  const wantsOrg = input.name !== undefined && input.name !== "";
  const wantsCustom = input.fqdn !== undefined && input.fqdn !== "";
  if (wantsOrg === wantsCustom) {
    throw badRequest(
      "Send either name (a name on our domain) or fqdn (your own domain), not both",
      "invalid_domain",
    );
  }
  if (wantsOrg) {
    const domain = (input.domain ?? env.BASE_DOMAIN).toLowerCase();
    if (!availableDomains(env).includes(domain)) {
      throw badRequest(`${domain} is not available`, "invalid_domain");
    }
    const label = input.name!.trim().toLowerCase();
    const problem = siteNameProblem(label, reservedExtra(env));
    if (problem) throw badRequest(problem, "invalid_domain");
    return {
      type: "organization" as const,
      hostname: `${label}.${domain}`,
      subdomain: label,
      domain,
    };
  }
  const parsed = parseFqdn(input.fqdn!);
  if (under(parsed.hostname, env.BASE_DOMAIN.toLowerCase())) {
    throw badRequest(`Use name for addresses on ${env.BASE_DOMAIN}`, "invalid_domain");
  }
  if (parsed.hostname === env.SAAS_CNAME_TARGET.toLowerCase()) {
    throw badRequest("That address is reserved", "invalid_domain");
  }
  return { type: "custom" as const, ...parsed };
}

async function assertHostFree(
  ctx: DomainContext,
  hostname: string,
  type: "organization" | "custom",
) {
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

/** A site's domains. Rows hidden by their owner (an old approval-era behaviour) are not shown. */
export async function listSiteDomains(db: Db, siteId: string) {
  return db
    .select()
    .from(domains)
    .where(and(eq(domains.siteId, siteId), eq(domains.deletedByUser, false)))
    .orderBy(asc(domains.createdAt), asc(domains.id));
}

export async function addDomain(ctx: DomainContext, site: Site, user: User, input: DomainInput) {
  const { db, env } = ctx;
  const target = resolveRequest(env, input);
  if (
    env.ROUTES &&
    env.PUBLISHED_SITES &&
    (await env.DB.query("SELECT 1 FROM retired_hosts WHERE host=$1", [target.hostname]).then(
      (r) => r.rows[0],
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
  if (!inserted.rowCount) {
    throw conflict(
      "Only one custom domain is allowed per site or this address is taken",
      "domain_limit",
    );
  }
  if (target.type === "custom") {
    let state: SaasState;
    try {
      state = await saasClient(env, ctx.fetch).create(target.hostname);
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
  return (await getDomain(db, id))!;
}

async function getDomain(db: Db, id: string) {
  const [row] = await db.select().from(domains).where(eq(domains.id, id)).limit(1);
  return row;
}

/** Removes a domain from a site. A custom hostname is released at Cloudflare first. */
export async function removeDomain(ctx: DomainContext, siteId: string, domainId: string) {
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

/** Re-reads one custom domain from Cloudflare and saves what changed. Returns the new row. */
async function refreshCustom(ctx: DomainContext, row: Domain): Promise<Domain> {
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

/** The "check now" button: moves what can move, then returns the site's domains. */
export async function verifySiteDomains(ctx: DomainContext, siteId: string) {
  const rows = await listSiteDomains(ctx.db, siteId);
  const out: Domain[] = [];
  for (const row of rows) {
    if (row.approvalStatus !== "approved") out.push(row); // left from the old approval step: nothing to check
    else if (row.type === "organization" && row.dnsStatus !== "active") {
      const [u] = await ctx.db
        .update(domains)
        .set({ dnsStatus: "active", updatedAt: new Date() })
        .where(eq(domains.id, row.id))
        .returning();
      out.push(u ?? row);
    } else if (row.type === "custom" && row.dnsStatus !== "active") {
      out.push(await refreshCustom(ctx, row));
    } else out.push(row);
  }
  return out;
}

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
      if (
        error instanceof Error &&
        "status" in error &&
        (error as { status: number }).status === 503
      ) {
        throw error;
      }
      run.errors.push(
        `${row.hostname}: ${error instanceof Error ? error.message : "check failed"}`,
      );
    }
  }
  return run;
}
