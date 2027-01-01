import type { Domain } from "../../db/schema";
import type { DnsRecord } from "../services/saas";

/** Build the DNS TXT record for a custom hostname ownership check. */
export function challenge(domain: Domain): DnsRecord {
  return {
    type: "TXT",
    name: `_agenticpages.${domain.hostname}`,
    value: `agenticpages=${domain.id}`,
  };
}
