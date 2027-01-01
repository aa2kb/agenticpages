import type { Domain } from "../../db/schema";
import type { DnsRecord } from "../services/saas";
import type { Bindings } from "../types";

/** Build the DNS TXT record for a custom hostname ownership check. */
export function challenge(d: Domain): DnsRecord {
  return { type: "TXT", name: `_agenticpages.${d.hostname}`, value: `agenticpages=${d.id}` };
}

/** Check DNS ownership and record the verified hostname against the workspace. */
export async function prove(env: Bindings, d: Domain, send: typeof fetch = fetch) {
  const proof = challenge(d);
  const read = async (name: string, type: "TXT" | "CNAME", value: string) => {
    const url = new URL("https://cloudflare-dns.com/dns-query");
    url.searchParams.set("name", name);
    url.searchParams.set("type", type);
    const res = await send(url.toString(), {
      headers: { accept: "application/dns-json" },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return false;
    const body = (await res.json()) as {
      Status: number;
      Answer?: { name: string; type: number; data: string }[];
    };
    return (
      body.Status === 0 &&
      body.Answer?.some(
        (r) =>
          r.name.toLowerCase().replace(/\.$/, "") === name &&
          (type === "TXT"
            ? r.type === 16 && r.data === `"${value}"`
            : r.type === 5 && r.data.toLowerCase().replace(/\.$/, "") === value.toLowerCase()),
      )
    );
  };
  if (
    !(await read(proof.name, "TXT", proof.value)) ||
    !(await read(d.hostname, "CNAME", env.SAAS_CNAME_TARGET))
  ) {
    return false;
  }
  const saved = await env.DB.query(
    "INSERT INTO hostname_proofs(domain_id,workspace_id,hostname,verified_at) SELECT d.id,s.workspace_id,d.hostname,$1 FROM domains d JOIN sites s ON d.site_id=s.id WHERE d.id=$2 AND d.hostname=$3 AND d.deleted_by_user=0 AND s.workspace_id IS NOT NULL ON CONFLICT DO NOTHING",
    [Date.now(), d.id, d.hostname],
  );
  if (saved.rowCount) return true;
  const known = await env.DB.query(
    "SELECT 1 FROM hostname_proofs h JOIN sites s ON h.workspace_id=s.workspace_id WHERE s.id=$1 AND h.domain_id=$2 AND h.hostname=$3",
    [d.siteId, d.id, d.hostname],
  );
  return known.rows.length > 0;
}
