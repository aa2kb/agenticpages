import { HttpError } from "../helpers/errors";
import { randomId } from "../helpers/ids";
/**
 * Cloudflare for SaaS custom hostnames: the part that gives a customer's own domain (`docs.example.com`) a
 * certificate and routes it to this Worker.
 *
 * Two modes, chosen with `SAAS_MODE`:
 * - `simulate` (local development and tests): no network. A hostname walks through the same states a real one does,
 *   one step per check, so the whole flow can be tried and tested.
 * - anything else (production): calls the Cloudflare API with `CF_SAAS_TOKEN` on the zone `CF_ZONE_ID`.
 */
import { isRecord } from "../helpers/is-record";
import { readJson } from "../helpers/read-json";
import type { Bindings } from "../types";
import { customHostnameAnswer } from "./custom-hostname";
import type { CustomHostname } from "./custom-hostname";

export type DnsRecord = { type: "CNAME" | "TXT"; name: string; value: string };

/** What Cloudflare (or the simulator) says about one custom hostname. */
export type SaasState = {
  id: string;
  /** Cloudflare's hostname status: pending, active, moved, deleted, blocked ... */
  hostnameStatus: string;
  /** Certificate status: initializing, pending_validation, pending_issuance, active ... */
  sslStatus: string;
  /** Extra records the customer must add (ownership TXT, certificate TXT). The CNAME is added by the caller. */
  records: DnsRecord[];
  errors: string[];
};

export type DomainDnsStatus = "pending_dns" | "pending_cert" | "active" | "failed";

export type SaasClient = {
  create(hostname: string): Promise<SaasState>;
  /** `previous` is the certificate status stored last time; the simulator uses it to take its next step. */
  get(id: string, previous?: string | null): Promise<SaasState>;
  remove(id: string): Promise<void>;
};

type Fetch = typeof fetch;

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

/** Build the API error for a hostname provider failure. */
export const saasError = (message: string): HttpError => new HttpError(502, "saas_error", message);

/** Check whether hostname verification runs in simulation mode. */
export function isSimulated(env: Pick<Bindings, "SAAS_MODE">): boolean {
  return env.SAAS_MODE === "simulate";
}

/** The walk a simulated hostname takes: one step each time it is checked. */
const SIM_STEPS: SaasState[] = [
  { id: "", hostnameStatus: "pending", sslStatus: "initializing", records: [], errors: [] },
  { id: "", hostnameStatus: "pending", sslStatus: "pending_validation", records: [], errors: [] },
  { id: "", hostnameStatus: "active", sslStatus: "pending_issuance", records: [], errors: [] },
  { id: "", hostnameStatus: "active", sslStatus: "active", records: [], errors: [] },
];

function simulated(): SaasClient {
  const at = (id: string, step: number): SaasState => {
    const state = SIM_STEPS[Math.min(step, SIM_STEPS.length - 1)];
    if (!state) throw new Error("Missing simulated hostname state");
    return { ...state, id };
  };
  return {
    async create() {
      return at(`sim_${randomId(16)}`, 0);
    },
    async get(id, previous) {
      const index = SIM_STEPS.findIndex((s) => s.sslStatus === previous);
      return at(id, index + 1);
    },
    async remove() {},
  };
}

function fromCloudflare(hostnameRecord: CustomHostname): SaasState {
  const records: DnsRecord[] = [];
  const own = hostnameRecord.ownership_verification;
  if (own?.name && own.value) records.push({ type: "TXT", name: own.name, value: own.value });
  for (const validation of hostnameRecord.ssl?.validation_records ?? []) {
    if (validation.txt_name && validation.txt_value) {
      records.push({ type: "TXT", name: validation.txt_name, value: validation.txt_value });
    }
  }
  const errors = [
    ...(hostnameRecord.verification_errors ?? []),
    ...(hostnameRecord.ssl?.validation_errors ?? []).map((e) => e.message ?? "").filter(Boolean),
  ];
  return {
    id: hostnameRecord.id,
    hostnameStatus: hostnameRecord.status ?? "pending",
    sslStatus: hostnameRecord.ssl?.status ?? "initializing",
    records,
    errors,
  };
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
    const { data: body } = customHostnameAnswer.safeParse(await readJson(res));
    if (!res.ok || !body || body.success === false) {
      throw saasError(
        `Cloudflare refused the request: ${body?.errors?.[0]?.message ?? `HTTP ${res.status}`}`,
      );
    }
    return body.result ?? null;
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
  return isRecord(body) && Array.isArray(body.result) && body.result.length > 0;
}
