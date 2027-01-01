import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";

import { apiKeys, sessions, users, workspaces, workspaceMembers } from "../db/schema";
import { sha256Hex } from "../lib/helpers/hash";
import { issueKey } from "../lib/routes/keys";
import { applyEvent } from "../lib/services/clerk-sync";
import { makeHarness } from "./support/helpers";

const anyDate: unknown = expect.any(Date);

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function disable(h: ReturnType<typeof makeHarness>, id: string, status: string) {
  const at = Date.now();
  h.env.CLERK_SECRET_KEY = "fixture";
  if (status === "deleted") return applyEvent(h.db, h.env, "user.deleted", { id }, at);
  const data = {
    id,
    primary_email_address_id: "main",
    email_addresses: [{ id: "main", email_address: "person1@example.com" }],
    first_name: "One",
    last_name: "Example",
    image_url: null,
    updated_at: at,
    locked: false,
    banned: true,
  };
  return applyEvent(h.db, h.env, "user.updated", data, at);
}

const mcp = { jsonrpc: "2.0", method: "ping", id: 1 };

describe("account status after local authentication", () => {
  for (const status of ["deleted", "banned"]) {
    it(`stops personal, app, CLI, MCP and session access after a Clerk account is ${status}`, async () => {
      const h = makeHarness({ CLERK_SECRET_KEY: "fixture" });
      const { user, key } = await h.user();
      const other = await h.user();
      const cli = await issueKey(h.db, user.id, "CLI", "device");
      const app = await issueKey(h.db, user.id, "App", "app");
      const headers = { cookie: "__Host-ap_session=local" };
      await h.db.insert(sessions).values({
        id: await sha256Hex("local"),
        userId: user.id,
        expiresAt: new Date(Date.now() + 600_000),
      });
      const teams = () => h.db.select().from(workspaces).orderBy(workspaces.id);
      const members = () => h.db.select().from(workspaceMembers).orderBy(workspaceMembers.id);
      const before = [await teams(), await members()];
      expect(before[0]?.length).toBeGreaterThan(0);
      const lookup = vi.fn().mockRejectedValue(new Error("provider offline"));
      vi.stubGlobal("fetch", lookup);
      expect((await h.call("GET", "/api/me", { key: "ap_wrong" })).status).toBe(401);
      expect((await h.call("GET", "/api/me", { key })).status).toBe(200);
      expect((await h.call("GET", "/api/me", { headers })).status).toBe(200);
      expect((await h.call("POST", "/mcp", { key: cli.secret, json: mcp })).status).toBe(200);
      await disable(h, user.clerkId, status);
      expect((await h.call("POST", "/mcp", { key: cli.secret, json: mcp })).status).toBe(401);
      for (const token of [key, cli.secret, app.secret]) {
        expect((await h.call("GET", "/api/me", { key: token })).status).toBe(401);
      }
      expect((await h.call("GET", "/api/me", { headers: { "x-api-key": key } })).status).toBe(401);
      expect((await h.call("GET", "/api/me", { headers })).status).toBe(401);
      expect((await h.call("GET", "/api/me", { key: other.key })).status).toBe(200);
      expect(lookup).not.toHaveBeenCalled();
      const keys = await h.db.select().from(apiKeys).where(eq(apiKeys.userId, user.id));
      expect(keys).toHaveLength(3);
      expect(keys.every((k) => k.revokedAt)).toBe(true);
      expect(await h.db.select().from(sessions)).toHaveLength(1);
      expect(await h.db.select().from(users).where(eq(users.id, user.id))).toMatchObject([
        { deletedAt: status === "deleted" ? anyDate : null, banned: status === "banned" },
      ]);
      expect([await teams(), await members()]).toEqual(before);
    });
  }

  it("checks an outstanding authorization code before issuing a new key", async () => {
    const h = makeHarness();
    const admin = await h.user("admin@example.com");
    const data = await h.call("POST", "/api/apps", {
      key: admin.key,
      json: { name: "Tool", callbackUrl: "https://tool.example/cb" },
    });
    const { key, user } = await h.user();
    const appId = data.field("app").appId;
    const auth = await h.call("POST", "/api/connect/authorize", { key, json: { appId } });
    expect(auth.status).toBe(200);
    await disable(h, user.clerkId, "deleted");
    const result = await h.call("POST", "/api/connect/exchange", {
      json: { appId, appSecret: data.field("appSecret"), code: auth.field("code") },
    });
    expect(result.field("error").code).toBe("invalid_code");
    expect(result.data).not.toHaveProperty("apiKey");
    expect(await h.db.select().from(apiKeys)).toHaveLength(2);
  });

  it("denies an already approved device before handing out its key", async () => {
    const h = makeHarness();
    const { key, user } = await h.user();
    const data = await h.call("POST", "/api/connect/device", { json: { clientName: "CLI" } });
    expect(
      (
        await h.call("POST", "/api/connect/device/approve", {
          key,
          json: { userCode: data.field("userCode") },
        })
      ).status,
    ).toBe(200);
    await disable(h, user.clerkId, "banned");
    const result = await h.call("POST", "/api/connect/device/poll", {
      json: { deviceCode: data.field("deviceCode") },
    });
    expect(result.data).toEqual({ status: "denied" });
    expect((await h.call("GET", "/api/me", { key })).status).toBe(401);
  });

  it("checks the local account on each read even when an unrevoked key remains", async () => {
    const h = makeHarness({ CLERK_SECRET_KEY: "fixture" });
    const { key, user } = await h.user();
    const lookup = vi.fn().mockRejectedValue(new Error("provider offline"));
    vi.stubGlobal("fetch", lookup);
    h.env.AP_READ_ONLY = "1";
    expect((await h.call("GET", "/api/me", { key })).status).toBe(200);
    await h.db.update(users).set({ banned: true }).where(eq(users.id, user.id));
    expect((await h.call("GET", "/api/me", { key })).status).toBe(401);
    expect(await h.db.select().from(apiKeys)).toMatchObject([
      { revokedAt: null, lastUsedAt: null },
    ]);
    expect(lookup).not.toHaveBeenCalled();
  });
});
