import { randomUUID } from "node:crypto";

import { readReply } from "./replies/read-reply";
import { errorFromResponse } from "./transport/error-from-response";
import { sendWithRetries } from "./transport/send";
import type { ApiOptions } from "./transport/send";
import type { Api, Io, RequestOptions } from "./types";

/** API creates that accept Idempotency-Key (mirrors IDEMPOTENT_OPERATIONS in server/middleware/idempotency.ts). */
export const IDEMPOTENT_CREATES = [
  /^\/api\/sites$/,
  /^\/api\/sites\/[^/]+\/versions$/,
  /^\/api\/api-keys$/,
  /^\/api\/sites\/[^/]+\/domains$/,
  /^\/api\/apps$/,
];

function queryUrl<T>(base: string, path: string, opts: RequestOptions<T>): URL {
  const url = new URL(path, `${base}/`);
  for (const [name, value] of Object.entries(opts.query ?? {})) {
    if (value !== undefined) url.searchParams.set(name, String(value));
  }
  return url;
}
function requestBody<T>(headers: Headers, opts: RequestOptions<T>): BodyInit | undefined {
  if (opts.json === undefined) return opts.body;
  headers.set("content-type", "application/json");
  return JSON.stringify(opts.json);
}
/** Create the CLI transport with authorization on API calls and safe retries. */
export function createApi(
  io: Pick<Io, "fetch" | "sleep" | "now">,
  { apiUrl, key }: { apiUrl: string; key: string | null },
  apiOpts: ApiOptions = {},
): Api {
  return {
    apiUrl,
    hasKey: key !== null,
    external: async (url, init) => sendWithRetries(io, { url, init, mode: "standard" }, apiOpts),
    async request<T>(method: string, path: string, opts: RequestOptions<T>): Promise<T> {
      const url = queryUrl(apiUrl, path, opts);
      const headers = new Headers(opts.headers);
      if (key) headers.set("authorization", `Bearer ${key}`);
      headers.set("accept", opts.binary ? "application/octet-stream" : "application/json");
      const body = requestBody(headers, opts);
      // Creates carry an Idempotency-Key (same key on every retry), so a lost response can be retried without a duplicate.
      let idempotent = opts.idempotent ?? false;
      if (method.toUpperCase() === "POST" && IDEMPOTENT_CREATES.some((p) => p.test(url.pathname))) {
        if (!headers.has("idempotency-key")) headers.set("idempotency-key", randomUUID());
        idempotent = true;
      }
      const init = { method, headers, ...(body === undefined ? {} : { body }) };
      const res = await sendWithRetries(
        io,
        { url: url.toString(), init, mode: idempotent ? "idempotent" : "standard" },
        apiOpts,
      );
      if (!res.ok) throw await errorFromResponse(res);
      return readReply(res, opts, apiUrl);
    },
  };
}
