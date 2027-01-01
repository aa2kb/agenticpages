import { expect, it } from "vitest";

import type { User } from "../../../db/schema";
import { sessions } from "../../../db/schema";
import { sha256Hex } from "../../../lib/helpers/hash";
import type { ServeHarness } from "../../support/testkit";
import { fetchHost, makeServeHarness, seedSite } from "../../support/testkit";

const HOST = "acme.agenticpages.test";
const page = (inner = "hi"): string =>
  `<!doctype html><html><head><title>t</title></head><body>${inner}</body></html>`;

// ---------------------------------------------------------------- proof tests (docs/decisions/user-content-domain.md)

async function signedInUser(harness: ServeHarness): Promise<{ user: User; value: string }> {
  const { user } = await harness.user("owner@example.com");
  const value = "cookie-value-for-test";
  await harness.db.insert(sessions).values({
    id: await sha256Hex(value),
    userId: user.id,
    expiresAt: new Date(Date.now() + 3_600_000),
  });
  return { user, value };
}

it("1. no user-host response carries Set-Cookie", async () => {
  const harness = makeServeHarness();
  await seedSite(harness, {
    files: { "index.html": page(), "404.html": page("nf") },
    access: "gated",
  });
  const pub = makeServeHarness();
  await seedSite(pub);
  for (const [target, path] of [
    [pub, "/"],
    [pub, "/nope"],
    [pub, "/__ap/gate/info"],
    [harness, "/"],
    [harness, "/__ap/gate/info"],
  ] as const) {
    const response = await fetchHost(target, HOST, {
      path,
      headers: { cookie: "__Host-ap_session=x", accept: "text/html" },
    });
    expect(response.headers.get("set-cookie"), path).toBeNull();
  }
});

it("2. a session cookie value presented from a user host does not sign anyone in", async () => {
  const harness = makeServeHarness();
  const { value } = await signedInUser(harness);
  // Wrong host for the cookie: the API only reads the session on the app host.
  for (const name of ["__Host-ap_session", "ap_session"]) {
    const onUserHost = await harness.call("GET", "/api/me", {
      host: HOST,
      headers: { cookie: `${name}=${value}` },
    });
    expect(onUserHost.status, name).toBe(401);
  }
  // Same value under the wrong name on the app host.
  expect(
    (await harness.call("GET", "/api/me", { headers: { cookie: `ap_session=${value}` } })).status,
  ).toBe(401);
  expect(
    (await harness.call("GET", "/api/me", { headers: { cookie: `__Host-ap_session=forged` } }))
      .status,
  ).toBe(401);
  // Control: the real cookie on the app host works.
  expect(
    (await harness.call("GET", "/api/me", { headers: { cookie: `__Host-ap_session=${value}` } }))
      .status,
  ).toBe(200);
});

it("3. a Clerk JWT never authenticates the API", async () => {
  const harness = makeServeHarness();
  await harness.user();
  const jwt = "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1c2VyXzEifQ.sig";
  const attempts: Record<string, string>[] = [
    { authorization: `Bearer ${jwt}` },
    { cookie: `__session=${jwt}` },
    { cookie: `__session=${jwt}`, authorization: `Bearer ${jwt}` },
  ];
  for (const headers of attempts) {
    expect((await harness.call("GET", "/api/me", { headers })).status).toBe(401);
    expect((await harness.call("GET", "/api/sites", { headers })).status).toBe(401);
  }
});

it("4. a state-changing call from a user-host origin is refused", async () => {
  const harness = makeServeHarness();
  const { value } = await signedInUser(harness);
  const cookie = `__Host-ap_session=${value}`;
  const body = { name: "k" };
  const evil = await harness.call("POST", "/api/api-keys", {
    json: body,
    headers: { cookie, origin: "https://evil.agenticpages.test", "x-ap-csrf": "1" },
  });
  expect(evil.status).toBe(403);
  const noHeader = await harness.call("POST", "/api/api-keys", {
    json: body,
    headers: { cookie, origin: "https://app.agenticpages.test" },
  });
  expect(noHeader.status).toBe(403);
  const good = await harness.call("POST", "/api/api-keys", {
    json: body,
    headers: { cookie, origin: "https://app.agenticpages.test", "x-ap-csrf": "1" },
  });
  expect(good.status).toBe(201);
});

it("5. reserved names are never served as sites", async () => {
  const harness = makeServeHarness();
  await seedSite(harness, { subdomain: "app2" });
  for (const label of ["www2x", "login", "admin", "api", "mail", "docs"]) {
    const response = await fetchHost(harness, `${label}.agenticpages.test`, { path: "/" });
    expect(response.status, label).toBe(404);
  }
});

it("6. the apex and the app host never return an R2 site body", async () => {
  const harness = makeServeHarness();
  await seedSite(harness, { files: { "index.html": page("SITE BODY"), "a.txt": "SITE BODY" } });
  const calls: string[] = [];
  const real = harness.rangeR2.get.bind(harness.rangeR2);
  harness.rangeR2.get = async (key: string, options?: R2GetOptions) => {
    calls.push(key);
    return real(key, options);
  };
  const ctx = { waitUntil() {}, passThroughOnException() {}, props: {} };
  const { handleRequest } = await import("../../../lib/handle");
  for (const host of ["agenticpages.test", "app.agenticpages.test"]) {
    for (const path of ["/", "/a.txt", "/index.html", "/__ap/file?token=x", "/__ap/gate/info"]) {
      const res = await handleRequest(new Request(`https://${host}${path}`), harness.env, ctx);
      expect(res, `${host}${path}`).toBeNull();
    }
  }
  expect(calls).toHaveLength(0);
});

it("an API path on a site host is the site's 404, not the API", async () => {
  const harness = makeServeHarness();
  await seedSite(harness);
  const response = await fetchHost(harness, HOST, { path: "/api/health" });
  expect(response.status).toBe(404);
  expect(response.text).toContain("Page not found");
});
