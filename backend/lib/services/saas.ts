/**
 * Cloudflare for SaaS custom hostnames: the part that gives a customer's own domain (`docs.example.com`) a
 * certificate and routes it to this Worker.
 *
 * Two modes, chosen with `SAAS_MODE`:
 * - `simulate` (local development and tests): no network. A hostname walks through the same states a real one does,
 *   one step per check, so the whole flow can be tried and tested.
 * - anything else (production): calls the Cloudflare API with `CF_SAAS_TOKEN` on the zone `CF_ZONE_ID`.
 */

import { HttpError } from "../helpers/errors";
import { readJson } from "../helpers/read-json";
import type { Bindings } from "../types";
import type { CustomHostname } from "./custom-hostname";
import { customHostnameAnswer } from "./custom-hostname";
import { fromCloudflare } from "./hostname-state";
import { isSimulated } from "./is-simulated";
import { saasError } from "./saas-error";
import type { Fetch, SaasClient } from "./saas-types";
import { simulated } from "./simulated-saas";

async function hostnameResponse(res: Response): Promise<CustomHostname | null> {
  const { data: body } = customHostnameAnswer.safeParse(await readJson(res));
  if (!res.ok || !body || body.success === false) {
    throw saasError(
      `Cloudflare refused the request: ${body?.errors?.[0]?.message ?? `HTTP ${res.status}`}`,
    );
  }
  return body.result ?? null;
}

function real(env: Bindings, doFetch: Fetch): SaasClient {
  const token = env.CF_SAAS_TOKEN;
  const zone = env.CF_ZONE_ID;
  if (!token || !zone) {
    throw new HttpError(
      503,
      "saas_not_configured",
      "Custom domains are not set up on this server yet",
    );
  }
  const base = `https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(zone)}/custom_hostnames`;

  async function call(
    path: string,
    init: RequestInit & { allowMissing?: boolean } = {},
  ): Promise<CustomHostname | null> {
    let res: Response;
    try {
      res = await doFetch(`${base}${path}`, {
        ...init,
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      });
    } catch {
      throw saasError("Could not reach Cloudflare. Try again in a minute.");
    }
    if (res.status === 404 && init.allowMissing) return null;

    return hostnameResponse(res);
  }
  return {
    async create(hostname) {
      const result = await call("", {
        method: "POST",
        body: JSON.stringify({
          hostname,
          ssl: { method: "http", type: "dv", settings: { min_tls_version: "1.2" } },
        }),
      });
      if (!result) throw saasError("Cloudflare returned no hostname");
      return fromCloudflare(result);
    },
    async get(id) {
      const result = await call(`/${encodeURIComponent(id)}`);
      if (!result) throw saasError("Cloudflare returned no hostname");
      return fromCloudflare(result);
    },
    async remove(id) {
      await call(`/${encodeURIComponent(id)}`, { method: "DELETE", allowMissing: true });
    },
  };
}

/** Select the configured custom hostname provider. */
export function saasClient(env: Bindings, doFetch: Fetch = fetch): SaasClient {
  return isSimulated(env) ? simulated() : real(env, doFetch);
}

export { dnsRecordExists } from "./dns-record-exists";
export { dnsStatusFor } from "./dns-status-for";
export { isSimulated } from "./is-simulated";
export { saasError } from "./saas-error";
export {
  type DnsRecord,
  type DomainDnsStatus,
  type SaasClient,
  type SaasState,
} from "./saas-types";
