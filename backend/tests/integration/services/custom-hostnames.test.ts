import { expect, it, vi } from "vitest";

import { domains } from "../../../db/schema";
import { makeHarness } from "../../support/harness";
import { seedSite } from "../../support/test-seed";

const real = { SAAS_MODE: "live", CF_SAAS_TOKEN: "t-secret", CF_ZONE_ID: "zone1" } as const;

function recordedUrl(url: Request | string | URL): string {
  return url instanceof Request ? url.url : url.toString();
}
function installDomainMock(seen: string[]): void {
  const respond = (body: unknown, status = 200): Response => Response.json(body, { status });
  const mock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const urlText = recordedUrl(url);
    const method = init?.method ?? "GET";
    seen.push(`${method} ${urlText.replace("https://api.cloudflare.com/client/v4", "")}`);
    if (urlText.includes("/dns_records")) {
      return respond({
        success: true,
        result: urlText.includes("name=taken.agenticpages.test") ? [{ id: "r" }] : [],
      });
    }
    if (
      method === "POST" &&
      typeof init?.body === "string" &&
      init.body.includes("bad.example.com")
    ) {
      return respond(
        { success: false, errors: [{ message: "Duplicate custom hostname found" }] },
        400,
      );
    }
    if (method === "POST") {
      return respond({
        success: true,
        result: {
          id: "cf1",
          status: "pending",
          ssl: { status: "pending_validation" },
          ownership_verification: {
            type: "txt",
            name: "_cf-custom-hostname.x.example.com",
            value: "abc",
          },
        },
      });
    }
    return respond({ success: true, result: {} });
  });
  vi.stubGlobal("fetch", mock);
}
it("is not available without a token", async () => {
  const harness = makeHarness({ SAAS_MODE: "live" });
  const admin = await harness.user("admin@example.com");
  const site = await seedSite(harness, admin.user.id);
  const response = await harness.post(`/api/sites/${site.id}/domains`, {
    key: admin.key,
    json: { fqdn: "x.example.com" },
  });
  expect(response.status).toBe(503);
  expect(response.field("error").code).toBe("saas_not_configured");
  expect(await harness.db.select().from(domains)).toHaveLength(0);
});

it("creates the hostname, saves nothing when Cloudflare refuses, and refuses names that already have DNS", async () => {
  const harness = makeHarness(real);
  const admin = await harness.user("admin@example.com");
  const site = await seedSite(harness, admin.user.id);
  const seen: string[] = [];
  installDomainMock(seen);
  try {
    const bad = await harness.post(`/api/sites/${site.id}/domains`, {
      key: admin.key,
      json: { fqdn: "bad.example.com" },
    });
    expect(bad.status).toBe(502);
    expect(bad.field("error").code).toBe("saas_error");
    const ok = await harness.post(`/api/sites/${site.id}/domains`, {
      key: admin.key,
      json: { fqdn: "x.example.com" },
    });
    expect(ok.status).toBe(201);
    expect(ok.field("domain").dnsRecords).toEqual([
      { type: "CNAME", name: "x.example.com", value: "edge.agenticpages.test" },
      { type: "TXT", name: "_cf-custom-hostname.x.example.com", value: "abc" },
    ]);
    expect(await harness.db.select().from(domains)).toHaveLength(1);
    const taken = await harness.post(`/api/sites/${site.id}/domains`, {
      key: admin.key,
      json: { name: "taken" },
    });
    expect(taken.field("error").code).toBe("domain_taken");
    expect(seen.some((s) => s.startsWith("POST /zones/zone1/custom_hostnames"))).toBe(true);
    // The token is sent but never returned.
    expect(JSON.stringify(ok.data)).not.toContain("t-secret");

    const id = ok.field("domain").id;
    await harness.delete(`/api/sites/${site.id}/domains/${id}`, { key: admin.key });
    expect(seen).toContain("DELETE /zones/zone1/custom_hostnames/cf1");
  } finally {
    vi.unstubAllGlobals();
  }
});

it("keeps the domain when Cloudflare can't delete it", async () => {
  const harness = makeHarness(real);
  const admin = await harness.user("admin@example.com");
  const site = await seedSite(harness, admin.user.id);
  const ok = Response.json({
    success: true,
    result: { id: "cf2", status: "pending", ssl: { status: "initializing" } },
  });

  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ok.clone()),
  );
  const added = await harness.post(`/api/sites/${site.id}/domains`, {
    key: admin.key,
    json: { fqdn: "y.example.com" },
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("{}", { status: 500 })),
  );
  try {
    const response = await harness.delete(
      `/api/sites/${site.id}/domains/${added.field("domain").id}`,
      {
        key: admin.key,
      },
    );
    expect(response.status).toBe(502);
    expect(await harness.db.select().from(domains)).toHaveLength(1);
  } finally {
    vi.unstubAllGlobals();
  }
});
