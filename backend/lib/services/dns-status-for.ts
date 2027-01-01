import type { DomainDnsStatus, SaasState } from "./saas-types";

const FAILED = /timed_out|expired|deleted|inactive|blocked|moved/;

/** Turns Cloudflare's two statuses into the one status the product shows. */
export function dnsStatusFor(
  state: Pick<SaasState, "hostnameStatus" | "sslStatus">,
): DomainDnsStatus {
  if (FAILED.test(state.hostnameStatus) || FAILED.test(state.sslStatus)) return "failed";
  if (state.hostnameStatus !== "active") return "pending_dns";
  if (state.sslStatus !== "active") return "pending_cert";
  return "active";
}
