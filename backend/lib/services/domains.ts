/**
 * A site's extra addresses.
 * - organization: a name under the platform domain (`docs.agenticpages.dev`). Active as soon as it is approved.
 * - custom: the customer's own domain (`docs.example.com`). Needs a certificate from Cloudflare for SaaS, so it walks
 *   pending_dns -> pending_cert -> active.
 * Everyone but an admin needs an admin's approval first (`pending_approval`); nothing is sent to Cloudflare before that.
 */
import { and, asc, count, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { domains, sites, users, type Domain, type Site, type User } from "../../db/schema";
import type { Db } from "../helpers/db";
import { badRequest, conflict, notFound } from "../helpers/errors";
import { newId } from "../helpers/ids";
import { reservedExtra, siteNameProblem } from "../helpers/reserved";
import { dnsRecordExists, dnsStatusFor, saasClient, type DnsRecord, type SaasState } from "./saas";
import type { Bindings } from "../types";

export const MAX_DOMAINS_PER_SITE = 5;
/** How many domains one cron run checks. The next run takes the rest. */
const CERT_BATCH = 50;

type Fetch = typeof fetch;
export type DomainContext = { env: Bindings; db: Db; fetch?: Fetch };

/** What we keep in `domains.verification_errors`: the text column holds a small JSON document. */
type Meta = { errors: string[]; records: DnsRecord[] };
const parseMeta = (raw: string | null): Meta => {
  if (!raw) return { errors: [], records: [] };
  try {
    const m = JSON.parse(raw) as Partial<Meta>;
    return { errors: Array.isArray(m.errors) ? m.errors : [], records: Array.isArray(m.records) ? m.records : [] };
  } catch {
    return { errors: [raw], records: [] };
  }
};
const metaFromState = (s: SaasState): string => JSON.stringify({ errors: s.errors, records: s.records } satisfies Meta);

export const availableDomains = (env: Pick<Bindings, "BASE_DOMAIN">) => [env.BASE_DOMAIN];

export function domainView(env: Pick<Bindings, "SAAS_CNAME_TARGET">, d: Domain) {
  const meta = parseMeta(d.verificationErrors);
  const dnsRecords: DnsRecord[] = d.type === "custom" ? [{ type: "CNAME", name: d.hostname, value: env.SAAS_CNAME_TARGET }, ...meta.records] : [];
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

export type DomainInput = { name?: string; domain?: string; fqdn?: string };

const HOST_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/** A valid public host name, lower-cased, or a 400. */
export function parseFqdn(raw: string): { hostname: string; subdomain: string; domain: string } {
  const hostname = raw.trim().toLowerCase().replace(/\.$/, "");
  if (hostname.length > 253) throw badRequest("That domain name is too long", "invalid_domain");
  const labels = hostname.split(".");
  if (labels.length < 2 || !labels.every((l) => HOST_LABEL.test(l))) throw badRequest("Enter a domain like docs.example.com", "invalid_domain");
  if (/^\d+$/.test(labels[labels.length - 1]!)) throw badRequest("Use a domain name, not an IP address", "invalid_domain");
  if (labels[labels.length - 1]!.length < 2) throw badRequest("Enter a domain like docs.example.com", "invalid_domain");
  // example.com has no sub-label: keep the whole name as the parent.
  if (labels.length === 2) return { hostname, subdomain: "@", domain: hostname };
  return { hostname, subdomain: labels[0]!, domain: labels.slice(1).join(".") };
}

const under = (hostname: string, base: string) => hostname === base || hostname.endsWith(`.${base.toLowerCase()}`);

/** Works out which host a request asks for, and what kind it is. Throws 400 when the input is not usable. */
export function resolveRequest(env: Bindings, input: DomainInput) {
  const wantsOrg = input.name !== undefined && input.name !== "";
  const wantsCustom = input.fqdn !== undefined && input.fqdn !== "";
  if (wantsOrg === wantsCustom) throw badRequest("Send either name (a name on our domain) or fqdn (your own domain), not both", "invalid_domain");
  if (wantsOrg) {
    const domain = (input.domain ?? env.BASE_DOMAIN).toLowerCase();
    if (!availableDomains(env).includes(domain)) throw badRequest(`${domain} is not available`, "invalid_domain");
    const label = input.name!.trim().toLowerCase();
    const problem = siteNameProblem(label, reservedExtra(env));
    if (problem) throw badRequest(problem, "invalid_domain");
    return { type: "organization" as const, hostname: `${label}.${domain}`, subdomain: label, domain };
  }
  const parsed = parseFqdn(input.fqdn!);
  if (under(parsed.hostname, env.BASE_DOMAIN.toLowerCase())) throw badRequest(`Use name for addresses on ${env.BASE_DOMAIN}`, "invalid_domain");
  if (parsed.hostname === env.SAAS_CNAME_TARGET.toLowerCase()) throw badRequest("That address is reserved", "invalid_domain");
  return { type: "custom" as const, ...parsed };
}

async function assertHostFree(ctx: DomainContext, hostname: string, type: "organization" | "custom") {
  const { db, env } = ctx;
  const [existing] = await db.select().from(domains).where(eq(domains.hostname, hostname)).limit(1);
  if (existing && existing.approvalStatus !== "rejected" && !existing.deletedByUser) throw conflict("That address is already in use", "domain_taken");
  if (type === "organization") {
    const label = hostname.slice(0, hostname.length - env.BASE_DOMAIN.length - 1);
    const [site] = await db.select({ id: sites.id }).from(sites).where(eq(sites.subdomain, label)).limit(1);
    if (site) throw conflict("That name is already in use", "domain_taken");
    if (await dnsRecordExists(env, hostname, ctx.fetch)) throw conflict("That name is already in use", "domain_taken");
  }
  return existing;
}

/** Sites list: hidden rows (removed while waiting for approval) are not shown. */
export async function listSiteDomains(db: Db, siteId: string) {
  return db.select().from(domains).where(and(eq(domains.siteId, siteId), eq(domains.deletedByUser, false))).orderBy(asc(domains.createdAt), asc(domains.id));
}

export async function addDomain(ctx: DomainContext, site: Site, user: User, input: DomainInput) {
  const { db, env } = ctx;
  const target = resolveRequest(env, input);
  const stale = await assertHostFree(ctx, target.hostname, target.type);

  const [{ n }] = await db
    .select({ n: count() })
    .from(domains)
    .where(and(eq(domains.siteId, site.id), eq(domains.deletedByUser, false), ne(domains.approvalStatus, "rejected")));
  if ((n ?? 0) >= MAX_DOMAINS_PER_SITE) throw conflict(`A site can have up to ${MAX_DOMAINS_PER_SITE} domains`, "domain_limit");

  const approved = user.isAdmin;
  let dnsStatus: Domain["dnsStatus"] = target.type === "organization" ? (approved ? "active" : "pending") : "pending_dns";
  let cfHostnameId: string | null = null;
  let sslStatus: string | null = null;
  let verificationErrors: string | null = null;
  if (approved && target.type === "custom") {
    // Cloudflare first: when it refuses, nothing is saved.
    const state = await saasClient(env, ctx.fetch).create(target.hostname);
    cfHostnameId = state.id;
    sslStatus = state.sslStatus;
    dnsStatus = dnsStatusFor(state);
    verificationErrors = metaFromState(state);
  }

  if (stale) await db.delete(domains).where(eq(domains.id, stale.id));
  const now = new Date();
  const [row] = await db
    .insert(domains)
    .values({
      id: newId("dm"),
      siteId: site.id,
      subdomain: target.subdomain,
      domain: target.domain,
      hostname: target.hostname,
      type: target.type,
      dnsStatus,
      approvalStatus: approved ? "approved" : "pending_approval",
      requestedBy: user.id,
      approvedBy: approved ? user.id : null,
      approvedAt: approved ? now : null,
      cfHostnameId,
      sslStatus,
      verificationErrors,
    })
    .returning();
  return row!;
}

async function getDomain(db: Db, id: string) {
  const [row] = await db.select().from(domains).where(eq(domains.id, id)).limit(1);
  return row;
}

export async function approveDomain(ctx: DomainContext, id: string, admin: User) {
  const { db, env } = ctx;
  const row = await getDomain(db, id);
  if (!row) throw notFound("No such domain request");
  if (row.approvalStatus !== "pending_approval" || row.deletedByUser) throw conflict("This request is not waiting for approval", "not_pending");

  let patch: Partial<Domain> = { dnsStatus: "active" };
  if (row.type === "organization") {
    const label = row.subdomain;
    const [site] = await db.select({ id: sites.id }).from(sites).where(eq(sites.subdomain, label)).limit(1);
    if (site) throw conflict("That name is already in use", "domain_taken");
    if (await dnsRecordExists(env, row.hostname, ctx.fetch)) throw conflict("That name is already in use", "domain_taken");
  } else {
    const state = await saasClient(env, ctx.fetch).create(row.hostname);
    patch = { cfHostnameId: state.id, sslStatus: state.sslStatus, dnsStatus: dnsStatusFor(state), verificationErrors: metaFromState(state) };
  }
  const [updated] = await db
    .update(domains)
    .set({ ...patch, approvalStatus: "approved", approvedBy: admin.id, approvedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(domains.id, id), eq(domains.approvalStatus, "pending_approval")))
    .returning();
  if (!updated) throw conflict("This request is not waiting for approval", "not_pending");
  return updated;
}

export async function rejectDomain(db: Db, id: string, admin: User) {
  const row = await getDomain(db, id);
  if (!row) throw notFound("No such domain request");
  if (row.approvalStatus !== "pending_approval" || row.deletedByUser) throw conflict("This request is not waiting for approval", "not_pending");
  const [updated] = await db
    .update(domains)
    .set({ approvalStatus: "rejected", approvedBy: admin.id, approvedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(domains.id, id), eq(domains.approvalStatus, "pending_approval")))
    .returning();
  if (!updated) throw conflict("This request is not waiting for approval", "not_pending");
  return updated;
}

/**
 * Removes a domain from a site. A request still waiting for approval is only hidden (admins keep seeing it, marked
 * as removed by the user); everything else is deleted, and a custom hostname is released at Cloudflare first.
 */
export async function removeDomain(ctx: DomainContext, siteId: string, domainId: string) {
  const { db, env } = ctx;
  const row = await getDomain(db, domainId);
  if (!row || row.siteId !== siteId || row.deletedByUser) throw notFound("No such domain");
  if (row.approvalStatus === "pending_approval") {
    await db.update(domains).set({ deletedByUser: true, updatedAt: new Date() }).where(eq(domains.id, row.id));
    return;
  }
  if (row.cfHostnameId) await saasClient(env, ctx.fetch).remove(row.cfHostnameId);
  await db.delete(domains).where(eq(domains.id, row.id));
}

/** Re-reads one approved custom domain from Cloudflare and saves what changed. Returns the new row. */
async function refreshCustom(ctx: DomainContext, row: Domain): Promise<Domain> {
  if (!row.cfHostnameId) return row;
  const state = await saasClient(ctx.env, ctx.fetch).get(row.cfHostnameId, row.sslStatus);
  const [updated] = await ctx.db
    .update(domains)
    .set({ dnsStatus: dnsStatusFor(state), sslStatus: state.sslStatus, verificationErrors: metaFromState(state), updatedAt: new Date() })
    .where(eq(domains.id, row.id))
    .returning();
  return updated ?? row;
}

/** The "check now" button: moves what can move, then returns the site's domains. */
export async function verifySiteDomains(ctx: DomainContext, siteId: string) {
  const rows = await listSiteDomains(ctx.db, siteId);
  const out: Domain[] = [];
  for (const row of rows) {
    if (row.approvalStatus !== "approved") out.push(row);
    else if (row.type === "organization" && row.dnsStatus !== "active") {
      const [u] = await ctx.db.update(domains).set({ dnsStatus: "active", updatedAt: new Date() }).where(eq(domains.id, row.id)).returning();
      out.push(u ?? row);
    } else if (row.type === "custom" && row.dnsStatus !== "active") out.push(await refreshCustom(ctx, row));
    else out.push(row);
  }
  return out;
}

export type CertRun = { processed: number; activated: number; failed: number; errors: string[] };

/** Cron: checks approved custom domains that are not active yet, oldest check first. */
export async function processPendingCerts(ctx: DomainContext): Promise<CertRun> {
  const rows = await ctx.db
    .select()
    .from(domains)
    .where(and(eq(domains.type, "custom"), eq(domains.approvalStatus, "approved"), inArray(domains.dnsStatus, ["pending_dns", "pending_cert"]), sql`${domains.cfHostnameId} is not null`))
    .orderBy(asc(domains.updatedAt))
    .limit(CERT_BATCH);
  const run: CertRun = { processed: 0, activated: 0, failed: 0, errors: [] };
  for (const row of rows) {
    run.processed++;
    try {
      const next = await refreshCustom(ctx, row);
      if (next.dnsStatus === "active") run.activated++;
      if (next.dnsStatus === "failed") run.failed++;
    } catch (e) {
      // A missing token fails every row the same way: stop and let the caller see it.
      if (e instanceof Error && "status" in e && (e as { status: number }).status === 503) throw e;
      run.errors.push(`${row.hostname}: ${e instanceof Error ? e.message : "check failed"}`);
    }
  }
  return run;
}

export type ApprovalStatusFilter = "pending_approval" | "approved" | "rejected" | "all";

export async function listApprovals(db: Db, filter: ApprovalStatusFilter, page: number, limit: number) {
  const where = filter === "all" ? undefined : eq(domains.approvalStatus, filter);
  const [{ total }] = await db.select({ total: count() }).from(domains).where(where);
  const rows = await db
    .select({ domain: domains, siteName: sites.name, siteSubdomain: sites.subdomain, requestedByEmail: users.email })
    .from(domains)
    .innerJoin(sites, eq(sites.id, domains.siteId))
    .leftJoin(users, eq(users.id, domains.requestedBy))
    .where(where)
    .orderBy(sql`case when ${domains.approvalStatus} = 'pending_approval' and ${domains.deletedByUser} = 0 then 0 else 1 end`, desc(domains.createdAt), desc(domains.id))
    .limit(limit)
    .offset((page - 1) * limit);
  return { total: total ?? 0, rows };
}
