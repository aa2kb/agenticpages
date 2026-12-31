import { createHmac, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiKeys, sessions, users, workspaces, workspaceMembers } from "../db/schema";
import { sha256Hex } from "../lib/helpers/hash";
import { issueKey } from "../lib/routes/keys";
import { makeHarness } from "./support/helpers";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const missing = () => Response.json({ errors: [{ code: "resource_not_found" }] }, { status: 404 });
const mcp = { jsonrpc: "2.0", method: "ping", id: 1 };

describe("account status after local authentication", () => {
  for (const status of ["deleted", "banned"]) {
    it(`stops personal, app, CLI, MCP and session access after a Clerk account is ${status} without a webhook`, async () => {
      const h = makeHarness({ CLERK_SECRET_KEY: "fixture" });
      const { user, key } = await h.user();
      const other = await h.user();
      const cli = await issueKey(h.db, user.id, "CLI", "device");
      const app = await issueKey(h.db, user.id, "App", "app");
      const headers = { cookie: "__Host-ap_session=local" };
      await h.db.insert(sessions).values({ id: await sha256Hex("local"), userId: user.id, expiresAt: new Date(Date.now() + 600_000) });
      const teams = () => h.db.select().from(workspaces).orderBy(workspaces.id);
      const members = () => h.db.select().from(workspaceMembers).orderBy(workspaceMembers.id);
      const before = [await teams(), await members()];
      expect(before[0].length).toBeGreaterThan(0);
      const start = Date.now();
      const clock = vi.spyOn(Date, "now").mockReturnValue(start);
      const lookup = vi.fn(async () => Response.json({ id: user.clerkId, banned: false }));
      vi.stubGlobal("fetch", lookup);
      expect((await h.call("GET", "/api/me", { key: "ap_wrong" })).status).toBe(401);
      expect(lookup).not.toHaveBeenCalled();
      expect((await h.call("GET", "/api/me", { key })).status).toBe(200);
      expect(lookup).toHaveBeenCalledWith("https://api.clerk.com/v1/users/" + encodeURIComponent(user.clerkId),
        expect.objectContaining({ redirect: "error", headers: { authorization: "Bearer fixture" } }));
      clock.mockReturnValue(start + 80_000);
      expect((await h.call("GET", "/api/me", { headers })).status).toBe(200);
      expect((await h.call("POST", "/mcp", { key: cli.secret, json: mcp })).status).toBe(200);
      expect(lookup).toHaveBeenCalledTimes(1);

      clock.mockReturnValue(start + 91_000);
      lookup.mockImplementationOnce(async () => status === "deleted" ? missing() : Response.json({ id: user.clerkId, banned: true }));
      expect((await h.call("POST", "/mcp", { key: cli.secret, json: mcp })).status).toBe(401);
      expect(lookup).toHaveBeenCalledTimes(2);
      lookup.mockRejectedValue(new Error("outage"));
      for (const token of [key, cli.secret, app.secret]) {
        expect((await h.call("GET", "/api/me", { key: token })).status).toBe(401);
      }
      expect((await h.call("GET", "/api/me", { headers: { "x-api-key": key } })).status).toBe(401);
      expect((await h.call("GET", "/api/me", { headers })).status).toBe(401);
      expect(lookup).toHaveBeenCalledTimes(2);
      expect((await h.call("GET", "/api/me", { key: other.key })).status).toBe(200);
      const keys = await h.db.select().from(apiKeys).where(eq(apiKeys.userId, user.id));
      expect(keys).toHaveLength(3);
      expect(keys.every(k => k.revokedAt)).toBe(true);
      expect(await h.db.select().from(sessions)).toHaveLength(1);
      expect(await h.db.select().from(users).where(eq(users.id, user.id))).toMatchObject([{ deleted: status === "deleted" }]);
      expect([await teams(), await members()]).toEqual(before);
    });
  }

  it.each(["user.deleted", "user.updated"])("honors a signed %s notice immediately, even during a cached active interval", async type => {
    const secret = randomBytes(32);
    const h = makeHarness({ CLERK_SECRET_KEY: "fixture", CLERK_WEBHOOK_SIGNING_SECRET: "whsec_" + secret.toString("base64") });
    const { key, user } = await h.user();
    vi.stubGlobal("fetch", async () => Response.json({ id: user.clerkId, banned: false }));
    expect((await h.call("GET", "/api/me", { key })).status).toBe(200);
    const body = JSON.stringify({ type, object: "event", data: { id: user.clerkId, banned: type === "user.updated" } });
    const ts = String(Math.floor(Date.now() / 1000));
    const signature = createHmac("sha256", secret).update(`msg_fixture.${ts}.${body}`).digest("base64");
    const headers = { "content-type": "application/json", "svix-id": "msg_fixture", "svix-timestamp": ts, "svix-signature": "v1," + signature };
    expect((await h.call("POST", "/api/webhooks/clerk", { body: body + " ", headers })).status).toBe(400);
    expect((await h.call("GET", "/api/me", { key })).status).toBe(200);
    expect((await h.call("POST", "/api/webhooks/clerk", { body, headers })).status).toBe(200);
    expect((await h.call("GET", "/api/me", { key })).status).toBe(401);
  });

  it("keeps valid credentials during outages, retries uncertain answers and never trusts a generic 404", async () => {
    const h = makeHarness({ CLERK_SECRET_KEY: "fixture" });
    const { key, user } = await h.user();
    const lookup = vi.fn()
      .mockRejectedValueOnce(new DOMException("Timeout", "TimeoutError"))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response("proxy error", { status: 404 }))
      .mockResolvedValueOnce(Response.json({ errors: [{ code: "other" }] }, { status: 404 }))
      .mockResolvedValueOnce(Response.json({ id: "other", banned: true }))
      .mockResolvedValueOnce(Response.json({ id: user.clerkId, banned: true }));
    vi.stubGlobal("fetch", lookup);
    for (let i = 0; i < 7; i++) expect((await h.call("GET", "/api/me", { key })).status).toBe(200);
    expect((await h.call("GET", "/api/me", { key })).status).toBe(401);
    expect(lookup).toHaveBeenCalledTimes(8);
  });

  it("checks an outstanding authorization code before issuing a new key", async () => {
    const h = makeHarness();
    const admin = await h.user("admin@example.com");
    const { data } = await h.call("POST", "/api/apps", { key: admin.key, json: { name: "Tool", callbackUrl: "https://tool.example/cb" } });
    const { key } = await h.user();
    const appId = data.app.appId;
    const auth = await h.call("POST", "/api/connect/authorize", { key, json: { appId } });
    expect(auth.status).toBe(200);
    h.env.CLERK_SECRET_KEY = "fixture";
    vi.stubGlobal("fetch", async () => missing());
    const result = await h.call("POST", "/api/connect/exchange", { json: { appId, appSecret: data.appSecret, code: auth.data.code } });
    expect(result.data.error.code).toBe("invalid_code");
    expect(result.data.apiKey).toBeUndefined();
    expect(await h.db.select().from(apiKeys)).toHaveLength(2);
  });

  it("denies an already approved device before handing out its key", async () => {
    const h = makeHarness();
    const { key, user } = await h.user();
    const { data } = await h.call("POST", "/api/connect/device", { json: { clientName: "CLI" } });
    expect((await h.call("POST", "/api/connect/device/approve", { key, json: { userCode: data.userCode } })).status).toBe(200);
    h.env.CLERK_SECRET_KEY = "fixture";
    vi.stubGlobal("fetch", async () => Response.json({ id: user.clerkId, banned: true }));
    const result = await h.call("POST", "/api/connect/device/poll", { json: { deviceCode: data.deviceCode } });
    expect(result.data).toEqual({ status: "denied" });
    expect((await h.call("GET", "/api/me", { key })).status).toBe(401);
  });

  it("refuses a confirmed deletion in maintenance without mutating the database", async () => {
    const h = makeHarness({ CLERK_SECRET_KEY: "fixture" });
    const { key } = await h.user();
    h.env.AP_READ_ONLY = "1";
    vi.stubGlobal("fetch", async () => missing());
    expect((await h.call("GET", "/api/me", { key })).status).toBe(401);
    expect(await h.db.select().from(apiKeys)).toMatchObject([{ revokedAt: null, lastUsedAt: null }]);
    expect(await h.db.select().from(users)).toMatchObject([{ deleted: false }]);
    h.env.AP_READ_ONLY = "0";
    expect((await h.call("GET", "/api/me", { key })).status).toBe(401);
    expect(await h.db.select().from(users)).toMatchObject([{ deleted: true }]);
  });
});
