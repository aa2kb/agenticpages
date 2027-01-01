import { expect, it } from "vitest";

import { gateCodes, viewerActivity } from "../../../db/schema";
import { parseJson } from "../../../lib/helpers/parse-json";
import { lastCode, cookieOf } from "../../support/gate-session";
import { postAction } from "../../support/post-gate";
import { fetchHost, makeServeHarness, seedSite } from "../../support/testkit";

const HOST = "acme.agenticpages.test";

it("shows the gate page to a browser and a JSON 401 to everything else", async () => {
  const harness = makeServeHarness();
  await seedSite(harness, { access: "gated" });
  const page = await fetchHost(harness, HOST, { path: "/", headers: { accept: "text/html" } });
  expect(page.status).toBe(401);
  expect(page.text).toContain("Demo site");
  expect(page.text).toContain('viewBox="0 0 512 512"');
  expect(page.text).toContain('fill="#FF5C35"');
  expect(page.headers.get("content-security-policy")).toMatch(/script-src 'nonce-[^']+'/);
  expect(page.headers.get("cache-control")).toBe("no-store");
  expect(page.text).not.toContain("hello");
  const api = await fetchHost(harness, HOST, {
    path: "/",
    headers: { accept: "application/json" },
  });
  expect(api.status).toBe(401);
  expect(parseJson(api.text)).toMatchObject({ error: { code: "sign_in_required" } });
});

it("completes the code flow, then serves the site with private caching", async () => {
  const harness = makeServeHarness();
  await seedSite(harness, { access: "gated" });
  const sent = await postAction(harness, { action: "send-code" }, { email: "Viewer@Example.com" });
  expect(sent.status).toBe(200);
  expect(harness.sent).toHaveLength(1);
  expect(harness.sent[0]!.to).toBe("viewer@example.com");
  const verified = await postAction(
    harness,
    { action: "verify-code" },
    {
      email: "viewer@example.com",
      code: lastCode(harness),
    },
  );
  expect(verified.status).toBe(200);
  const setCookie = verified.headers.get("set-cookie")!;
  expect(setCookie).toMatch(/^__Host-ap_viewer=/);
  for (const flag of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) {
    expect(setCookie).toContain(flag);
  }
  expect(setCookie).not.toMatch(/Domain=/i);
  const page = await fetchHost(harness, HOST, {
    path: "/",
    headers: { cookie: cookieOf(verified) },
  });
  expect(page.status).toBe(200);
  expect(page.text).toContain("hello");
  expect(page.headers.get("cache-control")).toBe("private, no-cache");
  expect((await harness.db.select().from(viewerActivity)).map((r) => r.email)).toEqual([
    "viewer@example.com",
  ]);
  const info = await fetchHost(harness, HOST, {
    path: "/__ap/gate/info",
    headers: { cookie: cookieOf(verified) },
  });
  expect(JSON.parse(info.text)).toMatchObject({
    authenticated: true,
    email: "viewer@example.com",
    accessLevel: "gated",
  });
});

it("uses the plain cookie name and no Secure flag over http", async () => {
  const harness = makeServeHarness();
  await seedSite(harness, { access: "gated" });
  const send = await fetchHost(harness, HOST, {
    path: "/__ap/gate/send-code",
    https: false,
    method: "POST",
    body: JSON.stringify({ email: "a@example.com" }),
    headers: { "content-type": "application/json", origin: `http://${HOST}` },
  });
  expect(send.status).toBe(200);
  const value = await fetchHost(harness, HOST, {
    path: "/__ap/gate/verify-code",
    https: false,
    method: "POST",
    body: JSON.stringify({ email: "a@example.com", code: lastCode(harness) }),
    headers: { "content-type": "application/json", origin: `http://${HOST}` },
  });
  expect(value.headers.get("set-cookie")).toMatch(/^ap_viewer=/);
  expect(value.headers.get("set-cookie")).not.toContain("Secure");
});

it("makes a code single use", async () => {
  const harness = makeServeHarness();
  await seedSite(harness, { access: "gated" });
  await postAction(harness, { action: "send-code" }, { email: "a@example.com" });
  const code = lastCode(harness);
  expect(
    (await postAction(harness, { action: "verify-code" }, { email: "a@example.com", code })).status,
  ).toBe(200);
  expect(
    (await postAction(harness, { action: "verify-code" }, { email: "a@example.com", code })).status,
  ).toBe(400);
});

it("stores only a hash of the code", async () => {
  const harness = makeServeHarness();
  await seedSite(harness, { access: "gated" });
  await postAction(harness, { action: "send-code" }, { email: "a@example.com" });
  const [row] = await harness.db.select().from(gateCodes);
  expect(JSON.stringify(row)).not.toContain(lastCode(harness));
  expect(row!.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(10 * 60_000);
});

it("refuses a wrong code, locks after 5 tries, and a new code resets", async () => {
  const harness = makeServeHarness();
  await seedSite(harness, { access: "gated" });
  await postAction(harness, { action: "send-code" }, { email: "a@example.com" });
  const real = lastCode(harness);
  const wrong = real === "000000" ? "111111" : "000000";
  for (let i = 0; i < 5; i++) {
    expect(
      (
        await postAction(
          harness,
          { action: "verify-code" },
          { email: "a@example.com", code: wrong },
        )
      ).status,
    ).toBe(400);
  }
  const locked = await postAction(
    harness,
    { action: "verify-code" },
    { email: "a@example.com", code: real },
  );
  expect(locked.status).toBe(429);
  expect(locked.headers.get("set-cookie")).toBeNull();
  await postAction(harness, { action: "send-code" }, { email: "a@example.com" });
  expect(
    (
      await postAction(
        harness,
        { action: "verify-code" },
        {
          email: "a@example.com",
          code: lastCode(harness),
        },
      )
    ).status,
  ).toBe(200);
});

it("refuses an expired code", async () => {
  const harness = makeServeHarness();
  await seedSite(harness, { access: "gated" });
  await postAction(harness, { action: "send-code" }, { email: "a@example.com" });
  await harness.db.update(gateCodes).set({ expiresAt: new Date(Date.now() - 1000) });
  expect(
    (
      await postAction(
        harness,
        { action: "verify-code" },
        {
          email: "a@example.com",
          code: lastCode(harness),
        },
      )
    ).status,
  ).toBe(400);
});
