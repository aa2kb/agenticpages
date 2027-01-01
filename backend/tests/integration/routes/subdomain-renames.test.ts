import { expect, it, vi } from "vitest";

import type { TestResponse } from "../../support/harness";
import { required } from "../../support/required";
import { sortedCopy } from "../../support/sorted-copy";
import { createSubdomainsFixture } from "../../support/subdomains-fixture";

it("starts with a private random workspace label and applies a workspace rename to every site", async () => {
  const {
    h: harness,
    key,
    ws,
    site,
    create,
    renameWs,
    renameSite,
    read,
  } = await createSubdomainsFixture();
  const second = await create("second");
  expect(ws.workspaceSubdomain).toMatch(/^ws-[a-z0-9]{16}$/);
  expect(site.workspaceSiteUrl).toBe(`https://original.${ws.workspaceSubdomain}.agenticpages.test`);
  const updated = await renameWs(" Google ");
  expect(updated.field("workspace")).toMatchObject({
    workspaceSubdomain: "google",
    domain: null,
  });
  expect((await renameSite("Nfotnabcurj")).field("site").workspaceSiteUrl).toBe(
    "https://nfotnabcurj.google.agenticpages.test",
  );
  expect(await read()).toMatchObject({
    subdomain: "original",
    workspaceSubdomain: "google",
    workspaceSiteReady: false,
  });
  expect(
    (await harness.get(`/api/sites/${second.id}`, { key })).field("site").workspaceSiteUrl,
  ).toBe("https://second.google.agenticpages.test");
  expect((await renameSite("another", second.id)).status).toBe(200);
});

it("rejects competing writes, preserves deadlines on retries and accepts the exact workspace and local label deadlines", async () => {
  const { h: harness, site, key, renameWs, renameSite, read } = await createSubdomainsFixture();
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now());
  const start = Date.now();
  try {
    for (const [rename, seconds] of [
      [renameWs, 86_400],
      [renameSite, 300],
    ] as const) {
      const results = await Promise.all([rename("alpha"), rename("bravo")]);
      expect(sortedCopy(results.map((r) => r.status))).toEqual([200, 429]);
      expect(results.find((r) => r.status === 429)?.headers.get("Retry-After")).toBe(
        String(seconds),
      );
    }
    const before = await read();
    expect(before.subdomainChangeAllowedAt).toBe(new Date(start + 300_000).toISOString());
    clock.mockReturnValue(start + 299_999);
    expect((await renameSite(required(before.siteSubdomain))).status).toBe(200);
    expect((await renameWs(required(before.workspaceSubdomain))).status).toBe(200);
    expect((await renameWs("charlie")).headers.get("Retry-After")).toBe("86101");
    const early = await harness.patch(`/api/sites/${site.id}`, {
      key,
      json: { siteSubdomain: "charlie", name: "Blocked" },
    });
    expect(early.status).toBe(429);
    expect((await read()).name).toBe(before.name);
    clock.mockReturnValue(start + 300_000);
    expect((await renameSite("charlie")).status).toBe(200);
    expect((await renameWs("charlie")).status).toBe(429);
    clock.mockReturnValue(start + 86_399_999);
    expect((await renameWs("charlie")).headers.get("Retry-After")).toBe("1");
    clock.mockReturnValue(start + 86_400_000);
    expect((await renameWs("charlie")).status).toBe(200);
  } finally {
    clock.mockRestore();
  }
});

it("requires confirmation before applying any part of a rename and keeps the original deadline on retries", async () => {
  const { h: harness, key, ws } = await createSubdomainsFixture();
  const updateSettings = (json: object): Promise<TestResponse> =>
    harness.patch("/api/workspaces/current", { key, json });
  for (const confirmSubdomain of [undefined, "different"]) {
    const denied = await updateSettings({
      workspaceSubdomain: "brand-new",
      confirmSubdomain,
      headerText: "#DEDDEF",
    });
    expect(denied.status).toBe(400);
    expect(denied.field("error").code).toBe("confirmation_required");
  }
  expect((await harness.get("/api/workspaces/current", { key })).field("workspace")).toMatchObject({
    workspaceSubdomain: ws.workspaceSubdomain,
    subdomainChangeAllowedAt: null,
    settings: { headerText: null },
  });
  const start = Date.now();
  const saved = await updateSettings({
    workspaceSubdomain: " Brand-New ",
    confirmSubdomain: "brand-new",
  });
  expect(saved.status).toBe(200);
  const until = required(saved.field("workspace").subdomainChangeAllowedAt);
  expect(Date.parse(until)).toBeGreaterThanOrEqual(start + 86_400_000);
  expect(Date.parse(until)).toBeLessThanOrEqual(Date.now() + 86_400_000);
  const retry = await updateSettings({ workspaceSubdomain: "brand-new", headerText: "#FFFFFF" });
  expect(retry.field("workspace")).toMatchObject({
    subdomainChangeAllowedAt: until,
    settings: { headerText: "#FFFFFF" },
  });
  const early = await updateSettings({
    workspaceSubdomain: "brand-next",
    confirmSubdomain: "brand-next",
    headerText: null,
  });
  expect(early.status).toBe(429);
  expect(early.field("error").code).toBe("subdomain_cooldown");
  expect(
    (await harness.get("/api/workspaces/current", { key })).field("workspace").settings.headerText,
  ).toBe("#FFFFFF");
});
