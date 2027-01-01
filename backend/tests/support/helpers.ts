import { createApi } from "../../lib/app";
import { createDb } from "../../lib/helpers/db";
import { issueKey } from "../../lib/routes/keys";
import { upsertUser } from "../../lib/services/users";
import type { Bindings } from "../../lib/types";
import { makeEnv } from "./env";

export type Harness = ReturnType<typeof makeHarness>;

export function makeHarness(overrides: Partial<Bindings> = {}) {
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
    key?: string;
    json?: unknown;
    body?: BodyInit;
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
        body: opt.json === undefined ? opt.body : JSON.stringify(opt.json),
      }),
      ctx.env,
      { waitUntil() {}, passThroughOnException() {}, props: {} },
    );
    const text = await res.text();
    let data: any = text;
    try {
      data = JSON.parse(text);
    } catch {
      /* not JSON */
    }
    return { status: res.status, data, headers: res.headers, res };
  }

  return { api, db, call, user, ...ctx };
}
