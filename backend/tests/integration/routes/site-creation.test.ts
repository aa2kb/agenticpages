import { expect, it, vi } from "vitest";

import { createSitesFixture } from "../../support/sites-fixture";

it("creates a site without an outbound request or stored image even with obsolete settings", async () => {
  const { h: harness, owner } = await createSitesFixture();
  Object.assign(harness.env, { COVER_GENERATION: "enabled", COVER_API_KEY: "unused-test-value" });
  const request = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(new Response(null, { status: 503 }));
  try {
    const res = await harness.post("/api/sites", {
      key: owner.key,
      json: { name: "Review", description: "Draft" },
    });
    expect(res.status).toBe(201);
    expect(request).not.toHaveBeenCalled();
    expect((await harness.r2.list()).objects).toEqual([]);
    expect(
      (await harness.get(`/api/sites/${res.field("site").id}/cover`, { key: owner.key })).status,
    ).toBe(404);
  } finally {
    request.mockRestore();
  }
});

it("keeps pre-existing site images private and readable by the owner", async () => {
  const { h: harness, owner, other, create } = await createSitesFixture();
  const site = await create(owner.key, { name: "Archive" });
  const path = `/api/sites/${site.id}/cover`;
  await harness.env.SITES.put(`covers/${site.id}.png`, "existing");
  expect((await harness.get(path, { key: owner.key })).data).toBe("existing");
  expect([403, 404]).toContain((await harness.get(path, { key: other.key })).status);
});

it("makes a site with version 0 live and a name-based address", async () => {
  const { h: harness, owner } = await createSitesFixture();
  const res = await harness.post("/api/sites", {
    key: owner.key,
    json: { name: "My Portfolio!" },
  });
  expect(res.status).toBe(201);
  expect(res.field("site")).toMatchObject({
    name: "My Portfolio!",
    subdomain: "my-portfolio",
    host: "my-portfolio.agenticpages.test",
    accessLevel: "private",
    activeVersion: 0,
    ownerId: owner.user.id,
  });
  expect(res.field("site").currentVersion).toMatchObject({
    version: 0,
    fileCount: 0,
    active: true,
  });
});

it("picks a random address when no name is given", async () => {
  const { h: harness, owner } = await createSitesFixture();
  const res = await harness.post("/api/sites", { key: owner.key, json: {} });
  expect(res.status).toBe(201);
  expect(res.field("site").subdomain).toMatch(/^site-[a-z0-9]{8}$/);
});

it("takes an explicit subdomain over the name", async () => {
  const { h: harness, owner } = await createSitesFixture();
  const res = await harness.post("/api/sites", {
    key: owner.key,
    json: { name: "Docs", subdomain: "Team-Docs" },
  });
  expect(res.field("site").subdomain).toBe("team-docs");
});

it("rejects reserved and invalid names", async () => {
  const { h: harness, owner } = await createSitesFixture();
  for (const subdomain of [
    "www",
    "app",
    "api",
    "ab",
    "-bad-",
    "has_underscore",
    "a--b",
    "clkmail1",
  ]) {
    const res = await harness.post("/api/sites", { key: owner.key, json: { subdomain } });
    expect(res.status, subdomain).toBe(400);
    expect(res.field("error").code).toBe("invalid_subdomain");
  }
});

it("rejects a taken name, also after the site was deleted", async () => {
  const { h: harness, owner, other, create } = await createSitesFixture();
  const json = { subdomain: "taken-name" };
  const site = await create(owner.key, json);
  const take = (): ReturnType<typeof harness.post> =>
    harness.post("/api/sites", { key: other.key, json });
  const denied = await take();
  expect(denied.field("error").code).toBe("name_taken");
  await harness.delete(`/api/sites/${site.id}`, { key: owner.key });
  const again = await take();
  expect(again.status).toBe(409);
});

it("needs a sign-in", async () => {
  const { h: harness } = await createSitesFixture();
  expect((await harness.post("/api/sites", { json: {} })).status).toBe(401);
});
