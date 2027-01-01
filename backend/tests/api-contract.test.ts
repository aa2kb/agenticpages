import { and, eq } from "drizzle-orm";
/**
 * The API contract for every operation: error shape, auth, ownership, input limits, rate limits, idempotency,
 * request ids, paging and the OpenAPI document. Conventions: docs/features/api-conventions.md.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  apiKeys,
  connectCodes,
  deviceSessions,
  idempotencyKeys,
  rateLimits,
  sessions,
  siteShares,
  sites,
} from "../db/schema";
import { createApi } from "../lib/app";
import { sha256Hex } from "../lib/helpers/hash";
import { listOperations } from "../lib/helpers/list-operations";
import { MAX_PATH_DEPTH, normalizePath } from "../lib/helpers/paths";
import { GLOBAL_LIMIT_PER_MINUTE } from "../lib/helpers/ratelimit";
import { IDEMPOTENT_OPERATIONS } from "../lib/middleware/idempotency";
import { MAX_SHARES_PER_SITE } from "../lib/routes/shares";
import { makeHarness } from "./support/helpers";
import type { Harness } from "./support/helpers";

const OPERATIONS = listOperations(createApi());
const API_OPS = OPERATIONS.filter((o) => o.path.startsWith("/api/"));

type Doc = {
  paths: Record<string, Record<string, any>>;
  components: { schemas: Record<string, any>; [k: string]: any };
  [k: string]: any;
};
const getDoc = async (h: Harness) => (await h.call("GET", "/api/openapi.json")).data as Doc;
const opDoc = (doc: Doc, operationId: string) => {
  for (const item of Object.values(doc.paths)) {
    for (const op of Object.values(item)) if (op?.operationId === operationId) return op;
  }
  throw new Error(`no ${operationId} in the document`);
};

const expectError = (
  r: { status: number; data: any; headers: Headers },
  status: number,
  code?: string,
) => {
  expect(r.status).toBe(status);
  expect(Object.keys(r.data)).toEqual(["error"]);
  expect(r.data.error.code).toMatch(/^[a-z][a-z0-9_]*$/);
  if (code) expect(r.data.error.code).toBe(code);
  expect(typeof r.data.error.message).toBe("string");
  expect(r.data.error.requestId).toBe(r.headers.get("x-request-id"));
};

/** Fills a path template: real ids where we have them, placeholders elsewhere. */
const fill = (path: string, ids: Record<string, string> = {}) =>
  path.replaceAll(
    /\{(\w+)\}/g,
    (_, name: string) =>
      ids[name] ??
      (
        {
          id: "st_aaaaaaaaaaaaaaaa",
          version: "0",
          domainId: "dm_aaaaaaaaaaaaaaaa",
          shareId: "sh_aaaaaaaaaaaaaaaa",
          path: "index.html",
        } as Record<string, string>
      )[name] ??
      "x",
  );

afterEach(() => vi.restoreAllMocks());

it("publishes the settings fields and binary preview contract", async () => {
  const doc = await getDoc(makeHarness());
  const request = (id: string) =>
    opDoc(doc, id).requestBody.content["application/json"].schema.properties;
  expect(Object.keys(request("updateWorkspace"))).toEqual(
    expect.arrayContaining([
      "workspaceSubdomain",
      "confirmSubdomain",
      "headerLogo",
      "headerBackground",
      "headerText",
      "headerAccent",
    ]),
  );
  expect(request("updateSite").headerEnabled.type).toBe("boolean");
  const read = opDoc(doc, "previewFile");
  expect(read["x-cli"]).toBe("files preview");
  expect(read.responses[200].content["application/octet-stream"].schema.format).toBe("binary");
});

describe("error contract", () => {
  it("answers every user and admin operation without a key with 401, and service ones without the token with 401", async () => {
    const h = makeHarness();
    const protectedOps = API_OPS.filter((o) => o.access !== "public");
    expect(protectedOps.length).toBeGreaterThan(50);
    for (const op of protectedOps) {
      const r = await h.call(op.method.toUpperCase(), fill(op.path), {
        json: op.method === "get" || op.method === "delete" ? undefined : {},
      });
      expectError(r, 401, "unauthorized");
    }
  });

  it("answers every admin operation with a user's key with 403", async () => {
    const h = makeHarness();
    const { key } = await h.user();
    const adminOps = API_OPS.filter((o) => o.access === "admin");
    expect(adminOps.length).toBeGreaterThan(5);
    for (const op of adminOps) {
      const r = await h.call(
        op.method.toUpperCase(),
        fill(op.path, { id: "us_aaaaaaaaaaaaaaaa" }),
        { key, json: op.method === "get" || op.method === "delete" ? undefined : {} },
      );
      expect(r.status, op.operationId).toBe(403);
      expectError(r, 403, "forbidden");
    }
  });

  it("refuses a wrong-shaped JSON body on every operation with field details", async () => {
    const h = makeHarness();
    const { key } = await h.user("admin@example.com");
    const doc = await getDoc(h);
    const withJson = API_OPS.filter(
      (o) =>
        o.access !== "service" &&
        opDoc(doc, o.operationId).requestBody?.content?.["application/json"],
    );
    expect(withJson.length).toBeGreaterThan(20);
    for (const op of withJson) {
      const r = await h.call(op.method.toUpperCase(), fill(op.path), { key, json: [1, 2, 3] });
      expect(r.status, op.operationId).toBe(400);
      expectError(r, 400, "invalid_request");
      expect(Array.isArray(r.data.error.details), op.operationId).toBe(true);
      expect(r.data.error.details[0]).toEqual({
        path: expect.any(String),
        message: expect.any(String),
      });
    }
  });

  it("lists every field problem in details", async () => {
    const h = makeHarness();
    const { key } = await h.user();
    const r = await h.call("POST", "/api/sites", {
      key,
      json: { name: "", subdomain: "x".repeat(64), description: 5 },
    });
    expectError(r, 400, "invalid_request");
    expect(r.data.error.details.map((d: { path: string }) => d.path).sort()).toEqual([
      "description",
      "name",
      "subdomain",
    ]);
  });

  it("gives 404 not_found for an unknown endpoint and 405 with Allow for a wrong method", async () => {
    const h = makeHarness();
    const { key } = await h.user();
    expectError(await h.call("GET", "/api/nope", { key }), 404, "not_found");
    const wrong = await h.call("PUT", "/api/sites", { key, json: {} });
    expectError(wrong, 405, "method_not_allowed");
    expect(wrong.headers.get("allow")).toBe("POST, GET, HEAD");
    const health = await h.call("DELETE", "/api/health", { key });
    expectError(health, 405, "method_not_allowed");
  });

  it("gives 400 invalid_json for a malformed body", async () => {
    const h = makeHarness();
    const { key } = await h.user();
    const r = await h.call("POST", "/api/sites", {
      key,
      body: '{"name": ',
      headers: { "content-type": "application/json" },
    });
    expectError(r, 400, "invalid_json");
    expect((await h.call("GET", "/api/sites", { key })).data.sites).toEqual([]);
  });

  it("gives 413 payload_too_large above the body cap, by header or by stream", async () => {
    const h = makeHarness();
    const { key } = await h.user();
    const big = JSON.stringify({ name: "x".repeat(5 * 1024 * 1024) });
    expectError(
      await h.call("POST", "/api/sites", {
        key,
        body: big,
        headers: { "content-type": "application/json", "content-length": String(big.length) },
      }),
      413,
      "payload_too_large",
    );
    const stream = new Blob([big]).stream();
    const res = await h.api.fetch(
      new Request("https://app.agenticpages.test/api/sites", {
        method: "POST",
        body: stream,
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        duplex: "half",
      } as RequestInit),
      h.env,
      { waitUntil() {}, passThroughOnException() {}, props: {} },
    );
    expect(res.status).toBe(413);
    expect(((await res.json()) as any).error.code).toBe("payload_too_large");
  });

  it("turns an unexpected failure into 500 internal_error and logs the request id without secrets", async () => {
    const h = makeHarness();
    const { key } = await h.user();
    const db = h.env.DB;
    const query = db.query.bind(db);
    db.query = ((q: { text: string } | string, params: unknown[]) => {
      if (/^select .* from "sites"/i.test(typeof q === "string" ? q : q.text)) {
        throw new Error("database exploded\n    at private@example.test:1:2");
      }
      return query(q, params);
    }) as typeof db.query;
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const r = await h.call("GET", "/api/sites/st_aaaaaaaaaaaaaaaa", {
      key,
      headers: { "x-request-id": "trace-1234567" },
    });
    expectError(r, 500, "internal_error");
    expect(r.data.error.requestId).toBe("trace-1234567");
    expect(r.data.error.message).not.toContain("exploded");
    const event = { code: "Error", level: "error", operation: "api.request" };
    const line = JSON.stringify({ ...event, traceId: "trace-1234567" });
    expect(log.mock.calls).toStrictEqual([[line]]);
  });
});

describe("request ids", () => {
  it("echoes a valid x-request-id, replaces an unsafe one and makes one up otherwise", async () => {
    const h = makeHarness();
    expect(
      (
        await h.call("GET", "/api/health", { headers: { "x-request-id": "my-trace.id:42" } })
      ).headers.get("x-request-id"),
    ).toBe("my-trace.id:42");
    const bad = (
      await h.call("GET", "/api/health", { headers: { "x-request-id": "bad id\twith spaces" } })
    ).headers.get("x-request-id");
    expect(bad).toMatch(/^req_[a-z0-9]{20}$/);
    const made = (await h.call("GET", "/api/me")).headers.get("x-request-id");
    expect(made).toMatch(/^req_[a-z0-9]{20}$/);
  });

  it("lets browsers read the request id and limit headers", async () => {
    const h = makeHarness();
    const r = await h.call("GET", "/api/health", { headers: { origin: "https://example.com" } });
    const exposed = (r.headers.get("access-control-expose-headers") ?? "").toLowerCase();
    for (const name of [
      "x-request-id",
      "retry-after",
      "x-ratelimit-limit",
      "x-ratelimit-remaining",
      "x-ratelimit-reset",
      "idempotent-replayed",
    ]) {
      expect(exposed).toContain(name);
    }
  });
});

describe("authorization", () => {
  it("answers 404 to every site operation on someone else's site, and changes nothing", async () => {
    const h = makeHarness();
    const owner = await h.user("owner@example.com");
    const other = await h.user("other@example.com");
    const site = (await h.call("POST", "/api/sites", { key: owner.key, json: { name: "Owned" } }))
      .data.site;
    await h.call("POST", `/api/sites/${site.id}/shares`, {
      key: owner.key,
      json: { email: "friend@example.com" },
    });
    const doc = await getDoc(h);
    const siteOps = API_OPS.filter(
      (o) => o.path.startsWith("/api/sites/{id}") && o.access === "user",
    );
    expect(siteOps.length).toBeGreaterThan(20);
    const before = JSON.stringify(await h.db.select().from(sites).where(eq(sites.id, site.id)));
    for (const op of siteOps) {
      const path =
        fill(op.path, { id: site.id }) +
        (op.operationId === "previewFile" ? "?path=index.html" : "");
      const media = opDoc(doc, op.operationId).requestBody?.content ?? {};
      let r;
      if (media["multipart/form-data"]) {
        const form = new FormData();
        form.append("files", new Blob(["hi"]), "index.html");
        r = await h.call(op.method.toUpperCase(), path, { key: other.key, body: form });
      } else if (media["application/json"]) {
        r = await h.call(op.method.toUpperCase(), path, {
          key: other.key,
          json: media["application/json"].example ?? {},
        });
      } else {
        r = await h.call(op.method.toUpperCase(), path, { key: other.key });
      }
      expect(r.status, `${op.operationId} ${JSON.stringify(r.data)}`).toBe(404);
      expectError(r, 404, "not_found");
    }
    // Signed-upload PUT with someone else's key.
    expect(
      (
        await h.call("PUT", `/api/sites/${site.id}/versions/0/files/index.html`, {
          key: other.key,
          body: "x",
        })
      ).status,
    ).toBe(404);
    expect(JSON.stringify(await h.db.select().from(sites).where(eq(sites.id, site.id)))).toBe(
      before,
    );
    expect(await h.db.select().from(siteShares).where(eq(siteShares.siteId, site.id))).toHaveLength(
      1,
    );
  });

  it("does not let one user revoke another's key or connection", async () => {
    const h = makeHarness();
    const a = await h.user();
    const b = await h.user();
    const [aKey] = await h.db.select().from(apiKeys).where(eq(apiKeys.userId, a.user.id));
    expectError(
      await h.call("DELETE", `/api/api-keys/${aKey!.id}`, { key: b.key }),
      404,
      "not_found",
    );
    expectError(
      await h.call("DELETE", `/api/connect/connections/${aKey!.id}`, { key: b.key }),
      404,
      "not_found",
    );
    expect((await h.call("GET", "/api/me", { key: a.key })).status).toBe(200);
  });

  it("rejects a revoked key on the very next request", async () => {
    const h = makeHarness();
    const { key } = await h.user();
    const second = (await h.call("POST", "/api/api-keys", { key, json: { name: "second" } })).data;
    expect((await h.call("GET", "/api/me", { key: second.apiKey })).status).toBe(200);
    expect((await h.call("DELETE", `/api/api-keys/${second.key.id}`, { key })).status).toBe(200);
    expectError(await h.call("GET", "/api/me", { key: second.apiKey }), 401, "unauthorized");
  });

  it("uses an expired connect code or device code at most never, and a device key once", async () => {
    const h = makeHarness();
    const admin = await h.user("admin@example.com");
    const person = await h.user();
    const app = (
      await h.call("POST", "/api/apps", {
        key: admin.key,
        json: { name: "Tool", callbackUrl: "https://example.com/cb" },
      })
    ).data;
    const auth = (
      await h.call("POST", "/api/connect/authorize", {
        key: person.key,
        json: { appId: app.app.appId },
      })
    ).data;
    await h.db
      .update(connectCodes)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(connectCodes.codeHash, await sha256Hex(auth.code)));
    const late = await h.call("POST", "/api/connect/exchange", {
      json: { appId: app.app.appId, appSecret: app.appSecret, code: auth.code },
    });
    expectError(late, 400, "invalid_code");

    const start = (await h.call("POST", "/api/connect/device", { json: { clientName: "Tool" } }))
      .data;
    await h.db
      .update(deviceSessions)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(deviceSessions.userCode, start.userCode));
    expectError(
      await h.call("POST", "/api/connect/device/approve", {
        key: person.key,
        json: { userCode: start.userCode },
      }),
      404,
      "not_found",
    );
    expect(
      (await h.call("POST", "/api/connect/device/poll", { json: { deviceCode: start.deviceCode } }))
        .data.status,
    ).toBe("expired");
  });

  it("accepts the session cookie on the app host only, and needs Origin plus x-ap-csrf to change data", async () => {
    const h = makeHarness();
    const { user } = await h.user();
    const cookie = "session-cookie-value-for-tests";
    await h.db.insert(sessions).values({
      id: await sha256Hex(cookie),
      userId: user.id,
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    const headers = { cookie: `__Host-ap_session=${cookie}` };
    expect((await h.call("GET", "/api/me", { headers })).status).toBe(200);
    expect((await h.call("GET", "/api/me", { headers, host: "agenticpages.test" })).status).toBe(
      401,
    );
    expect(
      (await h.call("GET", "/api/me", { headers, host: "someone.agenticpages.test" })).status,
    ).toBe(401);
    const origin = "https://app.agenticpages.test";
    expectError(
      await h.call("POST", "/api/api-keys", {
        json: { name: "x" },
        headers: { ...headers, origin },
      }),
      403,
      "forbidden",
    );
    expectError(
      await h.call("POST", "/api/api-keys", {
        json: { name: "x" },
        headers: { ...headers, origin: "https://evil.example", "x-ap-csrf": "1" },
      }),
      403,
      "forbidden",
    );
    expect(
      (
        await h.call("POST", "/api/api-keys", {
          json: { name: "x" },
          headers: { ...headers, origin, "x-ap-csrf": "1" },
        })
      ).status,
    ).toBe(201);
  });
});

describe("input limits", () => {
  it("caps every string and list a request can send", async () => {
    const h = makeHarness();
    const doc = await getDoc(h);
    const deref = (s: any): any =>
      s?.$ref ? doc.components.schemas[String(s.$ref).split("/").pop()!] : s;
    const open: string[] = [];
    const walk = (input: any, where: string, depth = 0) => {
      const s = deref(input);
      if (!s || depth > 10) return;
      for (const v of [...(s.anyOf ?? []), ...(s.oneOf ?? []), ...(s.allOf ?? [])]) {
        walk(v, where, depth + 1);
      }
      const types = Array.isArray(s.type) ? s.type : [s.type];
      if (
        types.includes("string") &&
        s.maxLength === undefined &&
        !s.enum &&
        s.const === undefined &&
        s.format !== "binary"
      ) {
        open.push(where);
      }
      if (types.includes("array") && s.maxItems === undefined) open.push(`${where} (list)`);
      for (const [k, v] of Object.entries(s.properties ?? {})) walk(v, `${where}.${k}`, depth + 1);
      if (s.items) walk(s.items, `${where}[]`, depth + 1);
    };
    for (const item of Object.values(doc.paths)) {
      for (const op of Object.values(item)) {
        if (!op?.operationId) continue;
        for (const p of op.parameters ?? []) walk(p.schema, `${op.operationId} ${p.in}:${p.name}`);
        for (const [type, media] of Object.entries<any>(op.requestBody?.content ?? {})) {
          walk(media.schema, `${op.operationId} ${type}`);
        }
      }
    }
    expect(open).toEqual([]);
  });

  it("normalises file paths and refuses unsafe ones", () => {
    expect(normalizePath(String.raw`./a\b/c.html`)).toBe("a/b/c.html");
    expect(normalizePath("/index.html")).toBe("index.html");
    for (const bad of [
      "",
      "a/../b",
      "../x",
      "a//b",
      "a/./b",
      "a\u0000b",
      "x".repeat(513),
      `${"d/".repeat(MAX_PATH_DEPTH + 1)}f`,
      `${"n".repeat(256)}.html`,
    ]) {
      expect(() => normalizePath(bad), JSON.stringify(bad.slice(0, 40))).toThrow();
    }
    expect(normalizePath(`${"d/".repeat(MAX_PATH_DEPTH)}f`)).toMatch(/f$/);
  });

  it("refuses unsafe paths through the API", async () => {
    const h = makeHarness();
    const { key } = await h.user();
    const site = (await h.call("POST", "/api/sites", { key, json: { name: "Paths" } })).data.site;
    for (const path of ["../etc/passwd", "a/../../b", "x\u0000.html"]) {
      const r = await h.call("POST", `/api/sites/${site.id}/versions/0/manifest`, {
        key,
        json: { files: [{ path, sha256: "a".repeat(64), size: 1 }] },
      });
      expect(r.status, path).toBe(400);
    }
  });

  it("refuses reserved names for sites and for domains on our domain", async () => {
    const h = makeHarness({ RESERVED_EXTRA: "taken-by-dns" });
    const { key } = await h.user();
    for (const subdomain of ["admin", "api", "taken-by-dns", "xn--abc"]) {
      expectError(
        await h.call("POST", "/api/sites", { key, json: { subdomain } }),
        400,
        "invalid_subdomain",
      );
    }
    const site = (await h.call("POST", "/api/sites", { key, json: { name: "Fine" } })).data.site;
    for (const name of ["www", "taken-by-dns"]) {
      expectError(
        await h.call("POST", `/api/sites/${site.id}/domains`, { key, json: { name } }),
        400,
        "invalid_domain",
      );
    }
    expect(
      (await h.call("GET", "/api/sites", { key })).data.sites.map((s: { id: string }) => s.id),
    ).toEqual([site.id]);
  });

  it("lowercases and checks share emails, and caps shares per site", async () => {
    const h = makeHarness();
    const { key } = await h.user();
    const site = (await h.call("POST", "/api/sites", { key, json: { name: "Shared" } })).data.site;
    expect(
      (
        await h.call("POST", `/api/sites/${site.id}/shares`, {
          key,
          json: { email: "  Ann@Example.COM " },
        })
      ).data.share.email,
    ).toBe("ann@example.com");
    expectError(
      await h.call("POST", `/api/sites/${site.id}/shares`, {
        key,
        json: { email: "not-an-email" },
      }),
      400,
      "invalid_request",
    );
    const rows = Array.from({ length: MAX_SHARES_PER_SITE - 1 }, (_, i) => ({
      id: `sh_fill${i}`,
      siteId: site.id,
      email: `p${i}@example.com`,
    }));
    for (let i = 0; i < rows.length; i += 100) {
      await h.db.insert(siteShares).values(rows.slice(i, i + 100));
    }
    expectError(
      await h.call("POST", `/api/sites/${site.id}/shares`, {
        key,
        json: { email: "one-too-many@example.com" },
      }),
      409,
      "too_many_shares",
    );
  });
});

describe("rate limits", () => {
  it("puts X-RateLimit headers on keyed requests and answers 429 with Retry-After past the global limit", async () => {
    const h = makeHarness();
    const { key, user } = await h.user();
    const ok = await h.call("GET", "/api/me", { key });
    expect(ok.headers.get("x-ratelimit-limit")).toBe(String(GLOBAL_LIMIT_PER_MINUTE));
    expect(Number(ok.headers.get("x-ratelimit-remaining"))).toBe(GLOBAL_LIMIT_PER_MINUTE - 1);
    expect(Number(ok.headers.get("x-ratelimit-reset"))).toBeGreaterThan(Date.now() / 1000);
    const [row] = await h.db.select().from(apiKeys).where(eq(apiKeys.userId, user.id));
    await h.db
      .update(rateLimits)
      .set({ count: GLOBAL_LIMIT_PER_MINUTE })
      .where(eq(rateLimits.key, `api:k:${row!.id}`));
    const limited = await h.call("GET", "/api/me", { key });
    expectError(limited, 429, "rate_limited");
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(limited.headers.get("x-ratelimit-remaining")).toBe("0");
    // Another key of someone else is not affected.
    expect((await h.call("GET", "/api/me", { key: (await h.user()).key })).status).toBe(200);
  });

  it("limits connect exchange per IP, device lookup per user and device poll per code", async () => {
    const h = makeHarness();
    const ip = { "cf-connecting-ip": "203.0.113.9" };
    for (let i = 0; i < 30; i++) {
      await h.call("POST", "/api/connect/exchange", {
        json: { appId: "app_x", appSecret: "s", code: "c" },
        headers: ip,
      });
    }
    const blocked = await h.call("POST", "/api/connect/exchange", {
      json: { appId: "app_y", appSecret: "s", code: "c" },
      headers: ip,
    });
    expectError(blocked, 429, "rate_limited");
    expect(blocked.headers.get("retry-after")).toBeTruthy();
    expect(
      (
        await h.call("POST", "/api/connect/exchange", {
          json: { appId: "app_y", appSecret: "s", code: "c" },
          headers: { "cf-connecting-ip": "203.0.113.10" },
        })
      ).status,
    ).toBe(401);

    const start = (await h.call("POST", "/api/connect/device", { json: { clientName: "Tool" } }))
      .data;
    const poll = await h.call("POST", "/api/connect/device/poll", {
      json: { deviceCode: start.deviceCode },
    });
    expect(poll.headers.get("x-ratelimit-limit")).toBe("120");

    const { key } = await h.user();
    const look = await h.call("GET", `/api/connect/device/lookup?userCode=${start.userCode}`, {
      key,
    });
    expect(look.status).toBe(200);
    expect(look.headers.get("x-ratelimit-limit")).toBe("60");
  });
});

describe("idempotency", () => {
  it("covers the five creates", () => {
    expect(IDEMPOTENT_OPERATIONS.map((o) => o.operationId).sort()).toEqual([
      "addSiteDomain",
      "createApiKey",
      "createApp",
      "createSite",
      "createVersion",
    ]);
    for (const o of IDEMPOTENT_OPERATIONS) {
      const op = OPERATIONS.find((x) => x.operationId === o.operationId)!;
      expect(o.method).toBe(op.method.toUpperCase());
      expect(o.pattern.test(fill(op.path))).toBe(true);
    }
  });

  it("replays the first response for the same key and body, and creates once", async () => {
    const h = makeHarness();
    const { key, user } = await h.user();
    const headers = { "idempotency-key": "create-site-1" };
    const first = await h.call("POST", "/api/sites", { key, json: { name: "Once" }, headers });
    expect(first.status).toBe(201);
    expect(first.headers.get("idempotent-replayed")).toBeNull();
    const second = await h.call("POST", "/api/sites", { key, json: { name: "Once" }, headers });
    expect(second.status).toBe(201);
    expect(second.headers.get("idempotent-replayed")).toBe("true");
    expect(second.data).toEqual(first.data);
    expect(await h.db.select().from(sites).where(eq(sites.ownerId, user.id))).toHaveLength(1);
    // A different body with the same key is refused.
    expectError(
      await h.call("POST", "/api/sites", { key, json: { name: "Twice" }, headers }),
      422,
      "idempotency_key_reused",
    );
    // Keys are per user.
    const other = await h.user();
    expect(
      (
        await h.call("POST", "/api/sites", { key: other.key, json: { name: "Once" }, headers })
      ).headers.get("idempotent-replayed"),
    ).toBeNull();
  });

  it("replays a new API key's secret but stores it encrypted", async () => {
    const h = makeHarness();
    const { key, user } = await h.user();
    const headers = { "idempotency-key": "new-key-1" };
    const first = await h.call("POST", "/api/api-keys", { key, json: { name: "ci" }, headers });
    const again = await h.call("POST", "/api/api-keys", { key, json: { name: "ci" }, headers });
    expect(again.data.apiKey).toBe(first.data.apiKey);
    expect(
      (await h.db.select().from(apiKeys).where(eq(apiKeys.userId, user.id))).filter(
        (k) => k.name === "ci",
      ),
    ).toHaveLength(1);
    const [stored] = await h.db
      .select()
      .from(idempotencyKeys)
      .where(eq(idempotencyKeys.key, "new-key-1"));
    expect(stored!.responseCipher).not.toContain(first.data.apiKey);
  });

  it("forgets failed requests, refuses a running one, and expires after 24 hours", async () => {
    const h = makeHarness();
    const { key, user } = await h.user();
    const headers = { "idempotency-key": "retry-me" };
    expect(
      (await h.call("POST", "/api/sites", { key, json: { subdomain: "admin" }, headers })).status,
    ).toBe(400);
    expect(
      await h.db.select().from(idempotencyKeys).where(eq(idempotencyKeys.userId, user.id)),
    ).toHaveLength(0);

    await h.db.insert(idempotencyKeys).values({
      userId: user.id,
      key: "running",
      method: "POST",
      path: "/api/sites",
      requestHash: "x",
    });
    const busy = await h.call("POST", "/api/sites", {
      key,
      json: {},
      headers: { "idempotency-key": "running" },
    });
    expect([409, 422]).toContain(busy.status);

    const first = await h.call("POST", "/api/sites", {
      key,
      json: {},
      headers: { "idempotency-key": "old" },
    });
    await h.db
      .update(idempotencyKeys)
      .set({ createdAt: new Date(Date.now() - 25 * 3_600_000) })
      .where(and(eq(idempotencyKeys.userId, user.id), eq(idempotencyKeys.key, "old")));
    const fresh = await h.call("POST", "/api/sites", {
      key,
      json: {},
      headers: { "idempotency-key": "old" },
    });
    expect(fresh.status).toBe(201);
    expect(fresh.headers.get("idempotent-replayed")).toBeNull();
    expect(fresh.data.site.id).not.toBe(first.data.site.id);
  });

  it("returns 409 idempotency_in_progress while the first request with that body runs", async () => {
    const h = makeHarness();
    const { key, user } = await h.user();
    const body = JSON.stringify({ name: "Slow" });
    await h.db.insert(idempotencyKeys).values({
      userId: user.id,
      key: "slow",
      method: "POST",
      path: "/api/sites",
      requestHash: await sha256Hex(`POST\n/api/sites\n${body}`),
    });
    const r = await h.call("POST", "/api/sites", {
      key,
      body,
      headers: { "content-type": "application/json", "idempotency-key": "slow" },
    });
    expectError(r, 409, "idempotency_in_progress");
    expect(r.headers.get("retry-after")).toBe("1");
  });

  it("refuses a malformed key", async () => {
    const h = makeHarness();
    const { key } = await h.user();
    expectError(
      await h.call("POST", "/api/sites", {
        key,
        json: {},
        headers: { "idempotency-key": "x".repeat(256) },
      }),
      400,
      "invalid_idempotency_key",
    );
    expect((await h.call("GET", "/api/sites", { key })).data.sites).toEqual([]);
  });
});

describe("paging", () => {
  const STATIC_LISTS = new Set(["listAvailableDomains", "listReservedSubdomains", "listCliFiles"]);
  // Views, not tables: one person's workspaces, one folder's directory, one page's threads, the grouped comment inbox
  // (newest 50 pages) and the visitor summary. docs/features/team-workspaces.md.
  const VIEWS = new Set([
    "listWorkspaces",
    "listJoinableWorkspaces",
    "listPages",
    "listComments",
    "listWorkspaceComments",
    "listVisitors",
  ]);

  it("accepts page and limit on every list and returns the same page object", async () => {
    const h = makeHarness();
    const doc = await getDoc(h);
    const lists = API_OPS.filter(
      (o) =>
        o.method === "get" &&
        o.operationId.startsWith("list") &&
        !STATIC_LISTS.has(o.operationId) &&
        !VIEWS.has(o.operationId),
    );
    expect(lists.length).toBeGreaterThan(10);
    for (const o of lists) {
      const op = opDoc(doc, o.operationId);
      const names = (op.parameters ?? [])
        .filter((p: any) => p.in === "query")
        .map((p: any) => p.name);
      expect(names, o.operationId).toEqual(expect.arrayContaining(["page", "limit"]));
      const limit = (op.parameters as any[]).find((p) => p.name === "limit").schema;
      expect(limit.maximum, o.operationId).toBe(100);
      const schema = op.responses["200"].content["application/json"].schema;
      const resolved = schema.$ref ? doc.components.schemas[schema.$ref.split("/").pop()] : schema;
      expect(resolved.properties.page, o.operationId).toEqual({
        $ref: "#/components/schemas/Page",
      });
    }
  });

  it("pages lists that used to return everything, and still returns everything without page or limit", async () => {
    const h = makeHarness();
    const { key } = await h.user();
    for (let i = 0; i < 3; i++) {
      await h.call("POST", "/api/api-keys", { key, json: { name: `k${i}` } });
    }
    const all = await h.call("GET", "/api/api-keys", { key });
    expect(all.data.keys).toHaveLength(4);
    expect(all.data.page).toEqual({ total: 4, page: 1, limit: 4, pages: 1 });
    const paged = await h.call("GET", "/api/api-keys?page=2&limit=3", { key });
    expect(paged.data.keys).toHaveLength(1);
    expect(paged.data.page).toEqual({ total: 4, page: 2, limit: 3, pages: 2 });
    expectError(await h.call("GET", "/api/api-keys?limit=101", { key }), 400, "invalid_request");
    expectError(await h.call("GET", "/api/sites?limit=0", { key }), 400, "invalid_request");
  });
});

describe("health", () => {
  it("reports the deployed commit when known, and the API version otherwise", async () => {
    expect((await makeHarness({ GIT_SHA: "abc1234" }).call("GET", "/api/health")).data).toEqual({
      status: "ok",
      database: true,
      version: "abc1234",
      apiVersion: "1.0.0",
    });
    expect((await makeHarness().call("GET", "/api/health")).data.version).toBe("1.0.0");
  });

  it("answers 503 degraded when the database does not", async () => {
    const h = makeHarness();
    h.env.DB.query = () => {
      throw new Error("down");
    };
    const r = await h.call("GET", "/api/health");
    expect(r.status).toBe(503);
    expect(r.data).toMatchObject({ status: "degraded", database: false });
  });
});

describe("OpenAPI document", () => {
  it("describes the API: version, licence, contact, servers and security schemes", async () => {
    const doc = await getDoc(makeHarness());
    expect(doc.openapi).toBe("3.1.0");
    expect(doc.info).toMatchObject({
      title: "AgenticPages API",
      version: "1.0.0",
      license: { name: "MIT" },
      contact: { url: "https://agenticpages.test" },
    });
    expect(doc.servers).toEqual([{ url: "https://agenticpages.test", description: "Production" }]);
    expect(Object.keys(doc.components.securitySchemes).sort()).toEqual([
      "apiKey",
      "serviceToken",
      "session",
    ]);
  });

  it("documents every operation fully", async () => {
    const doc = await getDoc(makeHarness());
    const seen = new Set<string>();
    for (const [path, item] of Object.entries(doc.paths)) {
      const declared = [...path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
      for (const [method, op] of Object.entries<any>(item)) {
        const id = op.operationId;
        expect(id, `${method} ${path}`).toBeTruthy();
        expect(seen.has(id), id).toBe(false);
        seen.add(id);
        expect(op.summary?.length, id).toBeGreaterThan(3);
        expect(op.description?.length, id).toBeGreaterThan(10);
        expect(op.tags?.length, id).toBeGreaterThan(0);
        const params = (op.parameters ?? [])
          .filter((p: any) => p.in === "path")
          .map((p: any) => p.name)
          .sort();
        expect(params, id).toEqual(declared);
        const info = OPERATIONS.find((o) => o.operationId === id)!;
        expect(info, id).toBeTruthy();
        expect(op.security, id).toEqual(
          info.access === "public"
            ? []
            : info.access === "service"
              ? [{ serviceToken: [] }]
              : [{ apiKey: [] }, { session: [] }],
        );
        const samples = op["x-codeSamples"] as { lang: string; source: string }[];
        expect(samples.find((s) => s.lang === "curl")?.source, id).toMatch(/^curl -X [A-Z]+ /);
        if (info.cli) {
          expect(samples.find((s) => s.lang === "Shell")?.source, id).toMatch(/^agenticpages /);
        }
        const json = op.requestBody?.content?.["application/json"];
        if (json) expect(json.example, id).toBeDefined();
        const ok = Object.entries<any>(op.responses).find(([s]) => /^[23]/.test(s));
        expect(ok, id).toBeTruthy();
        const okJson = ok![1].content?.["application/json"];
        if (okJson) expect(okJson.example, id).toBeDefined();
        if (path.startsWith("/api/")) {
          for (const s of ["400", "429", "500"]) expect(op.responses[s], `${id} ${s}`).toBeTruthy();
          if (info.access !== "public") {
            for (const s of ["401", "403", "404"]) {
              expect(op.responses[s], `${id} ${s}`).toBeTruthy();
            }
          }
          expect(ok![1].headers?.["x-request-id"], id).toBeTruthy();
        }
      }
    }
    expect(seen.size).toBe(OPERATIONS.length);
  });

  it("resolves every $ref and documents Idempotency-Key on the creates", async () => {
    const doc = await getDoc(makeHarness());
    const refs = new Set<string>();
    const collect = (v: unknown) => {
      if (Array.isArray(v)) v.forEach(collect);
      else if (v && typeof v === "object") {
        for (const [k, x] of Object.entries(v)) {
          if (k === "$ref") refs.add(String(x));
          else collect(x);
        }
      }
    };
    collect(doc);
    for (const ref of refs) {
      expect(ref.startsWith("#/components/schemas/"), ref).toBe(true);
      expect(doc.components.schemas[ref.split("/").pop()!], ref).toBeTruthy();
    }
    for (const o of IDEMPOTENT_OPERATIONS) {
      const op = opDoc(doc, o.operationId);
      expect(
        op.parameters.some((p: any) => p.in === "header" && p.name === "Idempotency-Key"),
        o.operationId,
      ).toBe(true);
      expect(op["x-codeSamples"].find((s: any) => s.lang === "curl").source).toContain(
        "Idempotency-Key",
      );
    }
  });

  it("gives a curl sample that matches the CLI's base URL and auth", async () => {
    const doc = await getDoc(makeHarness());
    const curl = opDoc(doc, "createSite")["x-codeSamples"].find((s: any) => s.lang === "curl")
      .source as string;
    expect(curl).toContain("curl -X POST 'https://agenticpages.test/api/sites'");
    expect(curl).toContain('-H "Authorization: Bearer $AGENTICPAGES_API_KEY"');
    expect(curl).toMatch(/-d '\{.*"name":"My portfolio".*\}'/);
  });
});

describe("unknown endpoints without a key", () => {
  it("answer 404 and 405 before the key check", async () => {
    const h = makeHarness();
    const missing = await h.call("GET", "/api/unknown");
    expect(missing.status).toBe(404);
    expect(missing.data.error.code).toBe("not_found");
    const wrong = await h.call("PATCH", "/api/health");
    expect(wrong.status).toBe(405);
    expect(wrong.headers.get("allow")).toContain("GET");
    const known = await h.call("GET", "/api/sites");
    expect(known.status).toBe(401);
  });
});

describe("read-only window", () => {
  it("refuses every mutation before auth, parsing, idempotency, uploads and webhooks", async () => {
    const h = makeHarness({ AP_READ_ONLY: "1" });
    for (const op of API_OPS.filter((o) => o.method !== "get")) {
      const res = await h.call(op.method.toUpperCase(), fill(op.path), {
        headers: { "Idempotency-Key": "pause" },
      });
      expectError(res, 503, "read_only");
      expect(res.headers.get("retry-after")).toBe("60");
      expect(res.data.error.message).toContain("temporarily read-only");
    }
    expect(h.sent).toHaveLength(0);
    expect(h.r2.objects.size).toBe(0);
    expect(await h.db.select().from(idempotencyKeys)).toHaveLength(0);
  });

  it("retains authenticated reads, blocks mixed MCP batches and resumes without a rebuild", async () => {
    const h = makeHarness();
    const { key } = await h.user();
    expect((await h.call("GET", "/api/health")).headers.get("x-ap-read-only")).toBe("0");
    h.env.AP_READ_ONLY = "1";
    for (const path of [
      "/api/me",
      "/api/workspaces",
      "/api/workspaces/current/activity",
      "/api/sites",
      "/api/health",
    ]) {
      expect((await h.call("GET", path, { key })).status, path).toBe(200);
    }
    expect((await h.call("GET", "/api/me")).status).toBe(401);
    const tool = (name: string) => ({
      jsonrpc: "2.0",
      method: "tools/call",
      id: 1,
      params: { name, arguments: {} },
    });
    const rpc = (json: unknown) => h.call("POST", "/mcp", { key, json });
    expect((await rpc(tool("list_sites"))).data.result.isError).toBe(false);
    for (const msg of [tool("publish_site"), [tool("list_sites"), tool("create_site")]]) {
      const r = await rpc(msg);
      expect(r.status).toBe(503);
      expect(r.headers.get("retry-after")).toBe("60");
    }
    expect((await h.db.select().from(apiKeys))[0]?.lastUsedAt).toBeNull();
    expect(await h.db.select().from(rateLimits)).toHaveLength(0);
    h.env.AP_READ_ONLY = "0";
    expect((await h.call("POST", "/api/api-keys", { key, json: { name: "resumed" } })).status).toBe(
      201,
    );
  });
});
