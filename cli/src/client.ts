import { randomUUID } from "node:crypto";

import { CliError } from "./types";
import type { Api, Io, RequestOptions } from "./types";

/** API creates that accept Idempotency-Key (mirrors IDEMPOTENT_OPERATIONS in server/middleware/idempotency.ts). */
export const IDEMPOTENT_CREATES = [
  /^\/api\/sites$/,
  /^\/api\/sites\/[^/]+\/versions$/,
  /^\/api\/api-keys$/,
  /^\/api\/sites\/[^/]+\/domains$/,
  /^\/api\/apps$/,
];

/** Retries after the first attempt. With backoff 0.5, 1, 2, 4 s (plus jitter) a request gives up after about 8 s of waiting. */
export const MAX_RETRIES = 4;
/** A Retry-After longer than this is not waited for: the error says when to try again instead. */
export const MAX_RETRY_AFTER_MS = 60_000;
const SAFE_METHODS: ReadonlySet<string> = new Set(["GET", "HEAD", "PUT", "DELETE", "OPTIONS"]);

/** Milliseconds to wait from a Retry-After header (seconds or an HTTP date), or null when there is none. */
export function parseRetryAfter(value: string | null, now: number): number | null {
  if (!value) return null;
  const v = value.trim();
  if (/^\d+$/.test(v)) return Number(v) * 1000;
  const at = Date.parse(v);
  return Number.isNaN(at) ? null : Math.max(0, at - now);
}

/** Exponential backoff with jitter: 0.5 s, 1 s, 2 s, 4 s, each between 75% and 125%. */
export const backoff = (attempt: number, random = Math.random) =>
  Math.round(500 * 2 ** attempt * (0.75 + random() / 2));

/**
 * Whether a failed attempt may be repeated. 429 is always safe: the server did nothing.
 * 5xx and network errors only for requests that are safe to send twice (GET, PUT, DELETE, or marked idempotent),
 * so a POST that may have worked (create a site, a key) is never repeated.
 */
export function retryable(method: string, idempotent: boolean, status: number | null): boolean {
  if (status === 429) return true;
  const safe = idempotent || SAFE_METHODS.has(method.toUpperCase());
  return safe && (status === null || status >= 500);
}

type ErrorBody = { error?: { code?: unknown; message?: unknown } };

const HINTS: Record<number, string> = {
  401: "Sign in with `agenticpages login`, or set AGENTICPAGES_API_KEY.",
};

/** Turns a failed response into a CliError with the server's code and message. */
export async function errorFromResponse(res: Response): Promise<CliError> {
  let code = `http_${res.status}`;
  let message = `The server answered ${res.status} ${res.statusText}`.trim();
  const text = await res.text().catch(() => "");
  try {
    const body = JSON.parse(text) as ErrorBody;
    if (typeof body.error?.message === "string") message = body.error.message;
    if (typeof body.error?.code === "string") code = body.error.code;
  } catch {
    if (!res.headers.get("content-type")?.includes("json")) {
      message = `Unexpected answer (${res.status}). Check --api-url`;
    }
  }
  if (res.status === 401 && !/sign|key|expired/i.test(message)) {
    message = `Not signed in. ${message}`;
  }
  let hint = HINTS[res.status] ?? null;
  if (res.status === 429) {
    const wait = parseRetryAfter(res.headers.get("retry-after"), Date.now());
    hint =
      wait === null
        ? "Too many requests. Wait a moment and try again."
        : `Too many requests. Try again in ${Math.ceil(wait / 1000)} s.`;
  }
  return new CliError(message, { code, status: res.status, hint });
}

export type ApiOptions = { onRetry?: (text: string) => void; random?: () => number };

export function createApi(
  io: Pick<Io, "fetch" | "sleep" | "now">,
  apiUrl: string,
  key: string | null,
  apiOpts: ApiOptions = {},
): Api {
  const once = async (url: string, init: RequestInit): Promise<Response> => {
    try {
      return await io.fetch(url, init);
    } catch (error) {
      const cause = (error as { cause?: { code?: string; message?: string } }).cause;
      throw new CliError(
        `Can't reach ${new URL(url).origin}: ${cause?.code ?? cause?.message ?? (error as Error).message}`,
        { code: "network_error", hint: "Check your connection and --api-url." },
      );
    }
  };

  /** One request with retries on 429, 5xx and network errors (see `retryable`), honouring Retry-After. */
  const send = async (url: string, init: RequestInit, idempotent = false): Promise<Response> => {
    const method = (init.method ?? "GET").toUpperCase();
    for (let attempt = 0; ; attempt++) {
      let res: Response | null = null;
      let failure: CliError | null = null;
      try {
        res = await once(url, init);
      } catch (error) {
        failure = error as CliError;
      }
      const status = res ? res.status : null;
      if (res && (res.ok || !retryable(method, idempotent, status))) return res;
      // Do not replay a change after the maintenance window without the user's knowledge.
      if (res?.status === 503 && res.headers.get("content-type")?.includes("application/json")) {
        const body = (await res
          .clone()
          .json()
          .catch(() => null)) as ErrorBody | null;
        if (body?.error?.code === "read_only") return res;
      }
      if (!res && !retryable(method, idempotent, null)) throw failure!;
      if (attempt >= MAX_RETRIES) {
        if (res) return res;
        throw failure!;
      }
      const after = res ? parseRetryAfter(res.headers.get("retry-after"), io.now()) : null;
      if (after !== null && after > MAX_RETRY_AFTER_MS) return res!;
      const wait = after ?? backoff(attempt, apiOpts.random);
      await res?.arrayBuffer().catch(() => null);
      apiOpts.onRetry?.(
        `${status === 429 ? "Rate limited" : status ? `Server error ${status}` : "Network error"}; retrying in ${(wait / 1000).toFixed(1)} s (${attempt + 1}/${MAX_RETRIES})`,
      );
      await io.sleep(wait);
    }
  };
  const external = (url: string, init: RequestInit) => send(url, init);

  return {
    apiUrl,
    hasKey: key !== null,
    external,
    async request<T = any>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
      const url = new URL(path, `${apiUrl}/`);
      for (const [k, v] of Object.entries(opts.query ?? {})) {
        if (v !== undefined) url.searchParams.set(k, String(v));
      }
      const headers = new Headers(opts.headers);
      if (key) headers.set("authorization", `Bearer ${key}`);
      headers.set("accept", opts.binary ? "application/octet-stream" : "application/json");
      let body = opts.body;
      if (opts.json !== undefined) {
        headers.set("content-type", "application/json");
        body = JSON.stringify(opts.json);
      }
      // Creates carry an Idempotency-Key (same key on every retry), so a lost response can be retried without a duplicate.
      let idempotent = opts.idempotent ?? false;
      if (method.toUpperCase() === "POST" && IDEMPOTENT_CREATES.some((p) => p.test(url.pathname))) {
        if (!headers.has("idempotency-key")) headers.set("idempotency-key", randomUUID());
        idempotent = true;
      }
      const res = await send(
        url.toString(),
        { method, headers, ...(body === undefined ? {} : { body }) },
        idempotent,
      );
      if (!res.ok) throw await errorFromResponse(res);
      if (opts.binary) {
        if (res.headers.get("content-type")?.split(";")[0] !== "application/octet-stream") {
          throw new CliError("Expected file bytes from the API.", {
            code: "unexpected_response",
            status: res.status,
          });
        }
        return new Uint8Array(await res.arrayBuffer()) as T;
      }
      const text = await res.text();
      if (!text) return {} as T;
      try {
        return JSON.parse(text) as T;
      } catch {
        throw new CliError(`The server did not answer with JSON. Check --api-url (${apiUrl})`, {
          code: "unexpected_response",
          status: res.status,
        });
      }
    },
  };
}

/** `st_...` ids pass through. Anything else is looked up by address (`my-site`, `acme.agenticpages.dev/my-site`) or name. */
export async function resolveSite(api: Api, ref: string): Promise<string> {
  if (/^st_[A-Za-z0-9]+$/.test(ref)) return ref;
  const address = ref.replace(/^https?:\/\//i, "").split(/[?#]/, 1)[0]!;
  const wanted = address.split("/", 1)[0]!.toLowerCase();
  for (let page = 1; page <= 20; page++) {
    const res = await api.request<{
      sites: { id: string; name: string; subdomain: string; host: string; url: string }[];
      page: { pages: number };
    }>("GET", "/api/sites", { query: { page, limit: 100 } });
    const hit =
      res.sites.find((s) => {
        const root = s.url?.replace(/^https?:\/\//i, "");
        if (!address.includes("/")) return s.subdomain === wanted || root === wanted;
        return Boolean(root) && (address === root || address.startsWith(`${root}/`));
      }) ??
      (!address.includes("/") && res.sites.find((s) => s.name.toLowerCase() === wanted));
    if (hit) return hit.id;
    if (page >= res.page.pages) break;
  }
  throw new CliError(`No site of yours matches "${ref}"`, {
    code: "not_found",
    status: 404,
    hint: "Use a site id (st_...) or its address. `agenticpages sites list` shows them.",
  });
}
