import { isRecord } from "../helpers/is-record";
import { readJson } from "../helpers/read-json";
import type { Bindings } from "../types";
import { isSimulated } from "./is-simulated";
import { saasError } from "./saas-error";
import type { Fetch } from "./saas-types";

function recordPresent(body: unknown): boolean {
  return isRecord(body) && Array.isArray(body.result) && body.result.length > 0;
}

/**
 * True when `hostname` already has a DNS record on our zone (a name we must not hand out).
 * Fails open when the token cannot read DNS (403) or is missing, and fails closed on network errors and 5xx.
 */
export async function dnsRecordExists(
  env: Bindings,
  hostname: string,
  doFetch: Fetch = fetch,
): Promise<boolean> {
  if (isSimulated(env) || !env.CF_SAAS_TOKEN || !env.CF_ZONE_ID) return false;
  let res: Response;
  try {
    res = await doFetch(
      `https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(env.CF_ZONE_ID)}/dns_records?name=${encodeURIComponent(hostname)}&per_page=1`,
      {
        headers: { authorization: `Bearer ${env.CF_SAAS_TOKEN}` },
      },
    );
  } catch {
    throw saasError("Could not check the name with Cloudflare. Try again in a minute.");
  }
  if (res.status === 401 || res.status === 403) return false;
  if (!res.ok) throw saasError("Could not check the name with Cloudflare. Try again in a minute.");
  const body = await readJson(res);

  return recordPresent(body);
}
