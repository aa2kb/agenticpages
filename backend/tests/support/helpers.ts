import { createApi } from "../../lib/app";
import { createDb } from "../../lib/helpers/db";
import { parseJson } from "../../lib/helpers/parse-json";
import { issueKey } from "../../lib/routes/keys";
import { upsertUser } from "../../lib/services/users";
import { makeEnv } from "./env";
import type { Overrides } from "./env";
import { readResponse } from "./read-response";

export type Harness = ReturnType<typeof makeHarness>;

/** The proof that a viewer page hands to the API. */
export function viewerProofIn(html: string): string {
  const proof = /proof:'([^']+)'/.exec(html)?.[1];
  if (proof === undefined) throw new Error("The page has no viewer proof");
  return proof;
}

export function makeHarness(overrides: Overrides = {}) {
  const api = createApi();
  const ctx = makeEnv(overrides);
  const db = createDb(ctx.env.DB);
  let counter = 0;

  /** A user plus an API key. `email` ending in admin@example.com becomes admin through ADMIN_EMAILS. */
  async function user(email = `person${++counter}@example.com`) {
    const u = await upsertUser(db, ctx.env, { clerkId: `clerk_${email}`, email });
    const { secret } = await issueKey(db, u.id, "test key", "user");
    return { user: u, key: secret };
  }

  type Options = {
    key?: string | undefined;
    json?: unknown;
    body?: BodyInit | undefined;
    headers?: Record<string, string>;
    host?: string;
  };
  /** Calls the API as if the request came in on `host` (default: the app host). */
  async function call(method: string, path: string, opt: Options = {}) {
    const headers = new Headers(opt.headers);
    if (opt.key) headers.set("authorization", `Bearer ${opt.key}`);
    if (opt.json !== undefined) headers.set("content-type", "application/json");
    const host = opt.host ?? "app.agenticpages.test";
    const res = await api.fetch(
      new Request(`https://${host}${path}`, {
        method,
        headers,
        body: opt.json === undefined ? (opt.body ?? null) : JSON.stringify(opt.json),
      }),
      ctx.env,
      { waitUntil() {}, passThroughOnException() {}, props: {} },
    );
    const text = await res.text();
    const parsed = parseJson(text);
    const data: unknown = parsed === undefined ? text : parsed;
    return { status: res.status, data, ...readResponse(data), headers: res.headers, res };
  }

  return {
    api,
    db,
    call,
    user,
    ...ctx,
    get: call.bind(null, "GET"),
    post: call.bind(null, "POST"),
    patch: call.bind(null, "PATCH"),
    put: call.bind(null, "PUT"),
    delete: call.bind(null, "DELETE"),
  };
}
