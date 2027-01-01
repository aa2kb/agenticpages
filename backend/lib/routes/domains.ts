import type { OpenAPIHono } from "@hono/zod-openapi";

import { defineOp, idParam, jsonBody, jsonResponse, z } from "../helpers/openapi";
import { OkSchema, OptionalPageQuery, PageMetaSchema, pageOf } from "../helpers/schemas";
import type { PageWindow } from "../helpers/schemas";
import {
  MAX_DOMAINS_PER_SITE,
  addDomain,
  domainView,
  listSiteDomains,
  removeDomain,
  verifySiteDomains,
} from "../services/domains";
import type { DomainContext } from "../services/domains";
import { requireSiteAccess } from "../services/sites";
import type { AppEnv } from "../types";
import { availableOp } from "./register-available-domains";

const LABEL_LIMIT = 63;
const DOMAIN_LIMIT = 253;

const DnsRecordSchema = z
  .object({ type: z.enum(["CNAME", "TXT"]), name: z.string(), value: z.string() })
  .openapi("DnsRecord");
export const DomainSchema = z
  .object({
    id: z.string().openapi({ example: "dm_a1b2c3d4e5f6g7h8" }),
    siteId: z.string(),
    hostname: z.string().openapi({ example: "docs.example.com" }),
    subdomain: z.string(),
    domain: z.string(),
    type: z.enum(["organization", "custom"]),
    dnsStatus: z.enum(["active", "pending", "pending_dns", "pending_cert", "failed"]),
    approvalStatus: z.enum(["pending_approval", "approved", "rejected"]),
    requestedBy: z.string().nullable(),
    approvedBy: z.string().nullable(),
    approvedAt: z.iso.datetime().nullable(),
    deletedByUser: z.boolean(),
    sslStatus: z.string().nullable(),
    dnsRecords: z
      .array(DnsRecordSchema)
      .openapi({ description: "Records to add at the DNS provider (custom domains)" }),
    verificationErrors: z.array(z.string()),
    createdAt: z.iso.datetime(),
  })
  .openapi("Domain");

const DomainListSchema = z
  .object({
    domains: z.array(DomainSchema),
    cnameTarget: z.string().openapi({ example: "edge.agenticpages.dev" }),
    maxDomains: z.number().int(),
    page: PageMetaSchema,
  })
  .openapi("DomainList");

const siteParam = z.object({ id: idParam("id", "st_a1b2c3d4e5f6g7h8") });

const listOp = defineOp({
  method: "get",
  path: "/api/sites/{id}/domains",
  operationId: "listSiteDomains",
  summary: "A site's domains",
  tags: ["Domains"],
  access: "user",
  cli: "domains list",
  cliExample: "agenticpages domains list st_xxx",
  request: { params: siteParam, query: OptionalPageQuery },
  responses: { 200: jsonResponse(DomainListSchema) },
});
const addOp = defineOp({
  method: "post",
  path: "/api/sites/{id}/domains",
  operationId: "addSiteDomain",
  tags: ["Domains"],
  access: "user",
  summary: "Add a domain to a site",
  description: `Use \`fqdn\` for a domain you own. After verification it redirects to the workspace viewer. Use \`name\` only when available-domains lists a suffix. Hosted workspace subdomains cannot be assigned to a single site. Up to ${MAX_DOMAINS_PER_SITE} per site.`,
  cli: "domains add",
  cliExample: "agenticpages domains add st_xxx --fqdn docs.example.com",
  request: {
    params: siteParam,
    body: jsonBody(
      z.object({
        name: z
          .string()
          .trim()
          .max(LABEL_LIMIT)
          .optional()
          .openapi({ example: "docs", description: "A name on our domain" }),
        domain: z.string().trim().max(DOMAIN_LIMIT).optional().openapi({
          description: "Which of our domains (see available-domains). Default: the main one",
        }),
        fqdn: z
          .string()
          .trim()
          .max(DOMAIN_LIMIT)
          .optional()
          .openapi({ example: "docs.example.com", description: "Your own domain" }),
      }),
    ),
  },
  responses: {
    201: jsonResponse(z.object({ domain: DomainSchema, cnameTarget: z.string() }), "Added"),
  },
});
const verifyOp = defineOp({
  method: "post",
  path: "/api/sites/{id}/domains/verify",
  operationId: "verifySiteDomains",
  summary: "Check the site's domains now",
  tags: ["Domains"],
  access: "user",
  cli: "domains verify",
  cliExample: "agenticpages domains verify st_xxx",
  request: { params: siteParam },
  responses: { 200: jsonResponse(DomainListSchema) },
});
const removeOp = defineOp({
  method: "delete",
  path: "/api/sites/{id}/domains/{domainId}",
  operationId: "removeSiteDomain",
  summary: "Remove a domain from a site",
  tags: ["Domains"],
  access: "user",
  cli: "domains remove",
  cliExample: "agenticpages domains remove st_xxx dm_xxx",
  request: {
    params: z.object({
      id: idParam("id", "st_a1b2c3d4e5f6g7h8"),
      domainId: idParam("domainId", "dm_a1b2c3d4e5f6g7h8"),
    }),
  },
  responses: { 200: jsonResponse(OkSchema) },
});

const domainContext = (c: {
  env: AppEnv["Bindings"];
  get: (k: "db") => AppEnv["Variables"]["db"];
}): DomainContext => ({
  env: c.env,
  db: c.get("db"),
});

const domainList = (
  c: Parameters<typeof domainContext>[0],
  all: Awaited<ReturnType<typeof listSiteDomains>>,
  query: PageWindow = {},
): {
  domains: ReturnType<typeof domainView>[];
  page: ReturnType<typeof pageOf>["page"];
  cnameTarget: string;
  maxDomains: number;
} => {
  const { items: rows, page } = pageOf(all, query);
  return {
    domains: rows.map((d) => domainView(c.env, d)),
    page,
    cnameTarget: c.env.SAAS_CNAME_TARGET,
    maxDomains: MAX_DOMAINS_PER_SITE,
  };
};

/** Document the public lookup and register the site domain operations. */
export function registerDomains(api: OpenAPIHono<AppEnv>): void {
  api.openAPIRegistry.registerPath(availableOp);

  api.openapi(listOp, async (c) => {
    const site = await requireSiteAccess(c, c.req.valid("param").id, "manage");
    return c.json(
      domainList(c, await listSiteDomains(c.get("db"), site.id), c.req.valid("query")),
      200,
    );
  });

  api.openapi(addOp, async (c) => {
    const site = await requireSiteAccess(c, c.req.valid("param").id, "manage");
    const row = await addDomain(domainContext(c), site, {
      user: c.get("user"),
      input: c.req.valid("json"),
    });
    return c.json({ domain: domainView(c.env, row), cnameTarget: c.env.SAAS_CNAME_TARGET }, 201);
  });

  api.openapi(verifyOp, async (c) => {
    const site = await requireSiteAccess(c, c.req.valid("param").id, "manage");
    return c.json(domainList(c, await verifySiteDomains(domainContext(c), site.id)), 200);
  });

  api.openapi(removeOp, async (c) => {
    const { id, domainId } = c.req.valid("param");
    const site = await requireSiteAccess(c, id, "manage");
    await removeDomain(domainContext(c), site.id, domainId);
    return c.json({ ok: true as const }, 200);
  });
}
