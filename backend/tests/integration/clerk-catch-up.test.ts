import type { Mock } from "vitest";
import { afterEach, expect, it, vi } from "vitest";

import { sessions, apiKeys } from "../../db/schema";
import { catchUp } from "../../lib/services/clerk-sync";
import { createClerkSyncFixture, instance, now, profile, missing } from "../support/clerk-fixture";

const session = vi.hoisted(() => vi.fn());
vi.mock("@clerk/backend", () => ({ verifyToken: session }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
const listItems = (
  profiles: object[],
  total = profiles.length,
): Mock<(url: string) => Promise<Response>> =>
  vi.fn(async (url: string) => {
    if (url.endsWith("/instance")) return Response.json({ id: instance });
    if (url.endsWith("/count")) return Response.json({ total_count: total });
    if (url.includes("users?")) return Response.json(profiles);
    const found = profiles.find(
      (p) => "id" in p && typeof p.id === "string" && url.endsWith(`/users/${p.id}`),
    );
    if (found) return Response.json(found);
    return missing();
  });
it("fills existing and missed profiles and confirms individual absences", async () => {
  const harness = createClerkSyncFixture();
  const first = await harness.user();
  const second = await harness.user();
  const fresh = {
    ...profile("fresh"),
    email_addresses: [{ id: "main", email_address: "new@example.test" }],
  };
  vi.stubGlobal("fetch", listItems([profile(first.user.clerkId), fresh]));
  expect(await catchUp(harness.db, harness.env)).toBe("complete");
  const all = await harness.read();
  expect(all).toHaveLength(3);
  expect(all.find((u) => u.clerkId === first.user.clerkId)?.clerkUpdatedAt).toEqual(new Date(now));
  expect(all.find((u) => u.clerkId === second.user.clerkId)?.deletedAt).toBeInstanceOf(Date);
  expect((await harness.get("/api/me", { key: second.key })).status).toBe(401);
});
it("returns 200, 401, 401 for a session and key after a missed deletion and delayed update", async () => {
  const harness = createClerkSyncFixture();
  const { user, key } = await harness.user();
  const id = user.clerkId;
  session.mockResolvedValue({ sub: id });
  vi.stubGlobal("fetch", async () => Response.json(profile(id)));
  const login = await harness.exchange();
  const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  const access = (): Promise<number[]> =>
    Promise.all(
      [{ headers: { cookie } }, { key }].map(
        async (opt) => (await harness.get("/api/me", opt)).status,
      ),
    );
  expect(await access()).toEqual([200, 200]);
  vi.stubGlobal("fetch", listItems([]));
  expect(await catchUp(harness.db, harness.env)).toBe("complete");
  expect(await access()).toEqual([401, 401]);
  expect(await harness.send("user.updated", profile(id, now + 10_000))).toBe(200);
  expect(await access()).toEqual([401, 401]);
  expect((await harness.read())[0]?.deletedAt).toBeInstanceOf(Date);
  expect((await harness.db.select().from(sessions))[0]?.expiresAt.getTime()).toBeLessThanOrEqual(
    Date.now(),
  );
  expect((await harness.db.select().from(apiKeys))[0]?.revokedAt).toBeInstanceOf(Date);
});

it("does not write after a partial list, timeout, non-specific 404 or mass deletion", async () => {
  const harness = createClerkSyncFixture();
  await harness.user();
  await harness.user();
  for (const failed of [
    listItems([], 1),
    vi.fn().mockRejectedValue(new Error("timeout")),
    listItems([]).mockResolvedValue(new Response(null, { status: 429 })),
    listItems([])
      .mockResolvedValueOnce(Response.json({ id: instance }))
      .mockResolvedValueOnce(Response.json({ total_count: 0 }))
      .mockResolvedValueOnce(new Response(null, { status: 404 })),
  ]) {
    vi.stubGlobal("fetch", failed);
    await expect(catchUp(harness.db, harness.env)).rejects.toThrow();
  }
  vi.stubGlobal("fetch", listItems([]));
  expect(await catchUp(harness.db, harness.env)).toBe("stopped");
  expect(await harness.read()).toMatchObject([{ deletedAt: null }, { deletedAt: null }]);
  expect(await harness.db.select().from(apiKeys)).toMatchObject([
    { revokedAt: null },
    { revokedAt: null },
  ]);
});
