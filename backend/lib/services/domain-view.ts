import type { Domain } from "../../db/schema";
import type { z } from "../helpers/openapi";
import { challenge } from "../hosting/ownership";
import type { DomainSchema } from "../routes/domains";
import type { Bindings } from "../types";
import { readDomainProblems } from "./domain-problems";
import type { DnsRecord } from "./saas";
/** Serialize a domain and its verification status for the API. */
export function domainView(
  env: Pick<Bindings, "SAAS_CNAME_TARGET" | "ROUTES" | "PUBLISHED_SITES">,
  domain: Domain,
): z.infer<typeof DomainSchema> {
  const meta = readDomainProblems(domain.verificationErrors);
  const dnsRecords: DnsRecord[] =
    domain.type === "custom"
      ? [{ type: "CNAME", name: domain.hostname, value: env.SAAS_CNAME_TARGET }, ...meta.records]
      : [];
  if (env.ROUTES && env.PUBLISHED_SITES && domain.type === "custom") {
    dnsRecords.push(challenge(domain));
  }
  return {
    id: domain.id,
    siteId: domain.siteId,
    hostname: domain.hostname,
    subdomain: domain.subdomain,
    domain: domain.domain,
    type: domain.type,
    dnsStatus: domain.dnsStatus,
    approvalStatus: domain.approvalStatus,
    requestedBy: domain.requestedBy,
    approvedBy: domain.approvedBy,
    approvedAt: domain.approvedAt ? domain.approvedAt.toISOString() : null,
    deletedByUser: domain.deletedByUser,
    sslStatus: domain.sslStatus,
    dnsRecords,
    verificationErrors: meta.errors,
    createdAt: domain.createdAt.toISOString(),
  };
}
