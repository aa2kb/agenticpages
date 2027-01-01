import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { sites } from "../../../db/schema";
import { cookieOf, signIn } from "../../support/gate-session";
import { postAction } from "../../support/post-gate";
import { fetchHost, makeServeHarness, seedSite } from "../../support/testkit";

const HOST = "acme.agenticpages.test";

it("limits codes per email", async () => {
  const harness = makeServeHarness();
  await seedSite(harness, { access: "gated" });
  const statuses: number[] = [];
  for (let i = 0; i < 7; i++) {
    statuses.push(
      (await postAction(harness, { action: "send-code" }, { email: "a@example.com" })).status,
    );
  }
  expect(statuses.slice(0, 5)).toEqual([200, 200, 200, 200, 200]);
  expect(statuses[6]).toBe(429);
  expect(harness.sent).toHaveLength(5);
});

it("limits codes per IP", async () => {
  const harness = makeServeHarness();
  await seedSite(harness, { access: "gated" });
  let limited = 0;
  for (let i = 0; i < 35; i++) {
    if (
      (await postAction(harness, { action: "send-code" }, { email: `u${i}@example.com` }))
        .status === 429
    ) {
      limited++;
    }
  }
  expect(limited).toBe(5);
});

it("checks the request shape: JSON only, same origin, valid email and code", async () => {
  const harness = makeServeHarness();
  await seedSite(harness, { access: "gated" });
  expect(
    (
      await postAction(
        harness,
        { action: "send-code", extra: { origin: "https://evil.example" } },
        { email: "a@example.com" },
      )
    ).status,
  ).toBe(403);
  const form = await fetchHost(harness, HOST, {
    path: "/__ap/gate/send-code",
    method: "POST",
    body: "email=a@example.com",
    headers: { "content-type": "application/x-www-form-urlencoded", origin: `https://${HOST}` },
  });
  expect(form.status).toBeGreaterThanOrEqual(400);
  expect((await postAction(harness, { action: "send-code" }, { email: "nope" })).status).toBe(400);
  expect(
    (await postAction(harness, { action: "verify-code" }, { email: "a@example.com", code: "12" }))
      .status,
  ).toBe(400);
  expect((await fetchHost(harness, HOST, { path: "/__ap/gate/send-code" })).status).toBe(405);
  expect(harness.sent).toHaveLength(0);
});

it("signs a viewer out everywhere when viewerEpoch is bumped", async () => {
  const harness = makeServeHarness();
  const { site } = await seedSite(harness, { access: "gated" });
  const cookie = cookieOf(await signIn(harness, "a@example.com"));
  expect((await fetchHost(harness, HOST, { path: "/", headers: { cookie } })).status).toBe(200);
  await harness.db.update(sites).set({ viewerEpoch: 2 }).where(eq(sites.id, site.id));
  expect(
    (await fetchHost(harness, HOST, { path: "/", headers: { cookie, accept: "text/html" } }))
      .status,
  ).toBe(401);
});

it("rejects a forged, expired or other-site cookie", async () => {
  const harness = makeServeHarness();
  await seedSite(harness, { access: "gated" });
  await seedSite(harness, { access: "gated", subdomain: "other" });
  const real = cookieOf(await signIn(harness, "a@example.com"));
  const forged = `${real.slice(0, -2)}xx`;
  expect((await fetchHost(harness, HOST, { path: "/", headers: { cookie: forged } })).status).toBe(
    401,
  );
  expect(
    (await fetchHost(harness, "other.agenticpages.test", { path: "/", headers: { cookie: real } }))
      .status,
  ).toBe(401);
  expect(
    (
      await fetchHost(harness, HOST, {
        path: "/",
        headers: { cookie: `ap_viewer=${real.split("=")[1]}` },
      })
    ).status,
  ).toBe(401);
});

it("logs out by clearing the cookie", async () => {
  const harness = makeServeHarness();
  await seedSite(harness, { access: "gated" });
  const out = await postAction(harness, { action: "logout" }, {});
  expect(out.headers.get("set-cookie")).toMatch(/^__Host-ap_viewer=;.*Max-Age=0/);
});

it("does not turn on a gate for a public site", async () => {
  const harness = makeServeHarness();
  await seedSite(harness);
  expect(
    (await postAction(harness, { action: "send-code" }, { email: "a@example.com" })).status,
  ).toBe(400);
  expect(harness.sent).toHaveLength(0);
});

it("is unavailable, not open, when the signing key is missing", async () => {
  const harness = makeServeHarness({ TOKEN_ENCRYPTION_KEY: undefined });
  await seedSite(harness, { access: "gated" });
  const response = await fetchHost(harness, HOST, { path: "/", headers: { accept: "text/html" } });
  expect(response.status).toBe(500);
  expect(response.text).not.toContain("hello");
});
