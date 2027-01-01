import { z } from "zod";

import type { Domain } from "../../db/schema";
import type { Bindings } from "../types";
import { challenge } from "./challenge";

const DNS_TIMEOUT = 5000;
const dnsReply = z.object({
  Status: z.number(),
  Answer: z.array(z.object({ name: z.string(), type: z.number(), data: z.string() })).optional(),
});
/** Check DNS ownership and record the verified hostname against the workspace. */
export async function prove(
  env: Bindings,
  domain: Domain,
  send: typeof fetch = fetch,
): Promise<boolean> {
  const proof = challenge(domain);
  const checkRecord = async (
    name: string,
    type: "TXT" | "CNAME",
    value: string,
  ): Promise<boolean | undefined> => {
    const url = new URL("https://cloudflare-dns.com/dns-query");
    url.searchParams.set("name", name);
    url.searchParams.set("type", type);
    const res = await send(url.toString(), {
      headers: { accept: "application/dns-json" },
      signal: AbortSignal.timeout(DNS_TIMEOUT),
    });
    if (!res.ok) return false;

    const body = dnsReply.parse(await res.json());
    return (
      body.Status === 0 &&
      body.Answer?.some(
        (record) =>
          record.name.toLowerCase().replace(/\.$/, "") === name &&
          (type === "TXT"
            ? record.type === 16 && record.data === `"${value}"`
            : record.type === 5 &&
              record.data.toLowerCase().replace(/\.$/, "") === value.toLowerCase()),
      )
    );
  };
  if (
    !(await checkRecord(proof.name, "TXT", proof.value)) ||
    !(await checkRecord(domain.hostname, "CNAME", env.SAAS_CNAME_TARGET))
  ) {
    return false;
  }
  const saved = await env.DB.query(
    "INSERT INTO hostname_proofs(domain_id,workspace_id,hostname,verified_at) SELECT d.id,s.workspace_id,d.hostname,$1 FROM domains d JOIN sites s ON d.site_id=s.id WHERE d.id=$2 AND d.hostname=$3 AND d.deleted_by_user=0 AND s.workspace_id IS NOT NULL ON CONFLICT DO NOTHING",
    [Date.now(), domain.id, domain.hostname],
  );
  if ((saved.rowCount ?? 0) > 0) return true;
  const known = await env.DB.query(
    "SELECT 1 FROM hostname_proofs h JOIN sites s ON h.workspace_id=s.workspace_id WHERE s.id=$1 AND h.domain_id=$2 AND h.hostname=$3",
    [domain.siteId, domain.id, domain.hostname],
  );
  return known.rows.length > 0;
}

export { challenge } from "./challenge";
