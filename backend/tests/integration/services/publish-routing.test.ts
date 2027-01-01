import { readFileSync } from "node:fs";

import { expect, it, vi } from "vitest";

import { syncRoutes } from "../../../lib/hosting/sync";
import { verifySiteDomains } from "../../../lib/services/domains";
import type { TestResponse, Harness } from "../../support/harness";
import { makeHarness } from "../../support/harness";
import { createHostingFixture } from "../../support/hosting-fixture";
import type { Fields } from "../../support/read-response";

async function stagePublication(): Promise<{
  context: ReturnType<typeof createHostingFixture>;
  harness: Harness;
  key: string;
  path: string;
  site: Fields["site"];
}> {
  const context = createHostingFixture();
  const harness = makeHarness({ PUBLISHED_SITES: context.env.SITES, ROUTES: context.env.ROUTES });
  await harness.env.DB.query(
    readFileSync(new URL("../../../lib/hosting/staging.sql", import.meta.url), "utf8"),
  );
  const { key } = await harness.user();
  const create = await harness.post("/api/sites", {
    key,
    json: { subdomain: "hello-demo", accessLevel: "public" },
  });
  expect(create.status).toBe(201);
  const site = create.field("site");
  const path = `/api/sites/${site.id}`;
  return { context, harness, key, path, site };
}
type AliasOptions = Awaited<ReturnType<typeof stagePublication>> & {
  now: number;
  readResource: (host?: string) => Promise<string>;
};
async function checkAlias({
  harness,
  key,
  site,
  path,
  now,
  readResource,
}: Omit<AliasOptions, "context">): Promise<Fields["domain"]> {
  const added = await harness.post(`${path}/domains`, {
    key,
    json: { fqdn: "demo.example.org" },
  });
  expect(added.status).toBe(201);
  const alias = added.field("domain");
  const dns = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const txt = url.searchParams.get("type") === "TXT";
    return Response.json({
      Status: 0,
      Answer: [
        {
          type: txt ? 16 : 5,
          name: url.searchParams.get("name"),
          data: txt ? `"agenticpages=${alias.id}"` : `${harness.env.SAAS_CNAME_TARGET}.`,
        },
      ],
    });
  });
  for (let i = 0; i < 4; i++) {
    await verifySiteDomains({ db: harness.db, env: harness.env, fetch: dns }, site.id);
  }
  await syncRoutes(harness.env, now + 9000);
  expect(await readResource(alias.hostname)).toBe("updated");
  expect(dns).toHaveBeenCalledTimes(2);
  return alias;
}
it("publishes last, retains the old page on failure, retries KV, checks both DNS records and revokes both aliases", async () => {
  const { context, harness, key, path, site } = await stagePublication();
  const upload = async (
    html: string,
    { asset = false }: { asset?: boolean } = {},
  ): Promise<void> => {
    const form = new FormData();
    form.append("files", new File([html], "index.html"));
    if (asset) form.append("files", new File(["body{}"], "assets/main.12345678.css"));
    expect((await harness.post(`${path}/versions/0/upload`, { key, body: form })).status).toBe(200);
  };
  const activate = (): Promise<TestResponse> =>
    harness.put(`${path}/active-version`, { key, json: { version: 0 } });
  await upload("hello");
  const live = await activate();
  expect(live.status, JSON.stringify(live.data)).toBe(200);
  const now = Date.now() + 100;
  context.kv.put.mockRejectedValueOnce(new Error("throttle"));
  await syncRoutes(harness.env, now);
  expect(context.records.size).toBe(0);
  await syncRoutes(harness.env, now + 4000);
  const readResource = async (host = "hello-demo.agenticpages.test"): Promise<string> =>
    (await context.request("/", host)).text();
  expect(await readResource()).toBe("hello");
  await upload("updated");
  expect((await activate()).status).toBe(200);
  await syncRoutes(harness.env, now + 6000);
  expect(context.kv.put).toHaveBeenCalledTimes(2);
  expect(await readResource()).toBe("updated");
  await upload("interrupted", { asset: true });
  vi.spyOn(context.storage, "put").mockRejectedValueOnce(new Error("simulated storage outage"));
  expect((await activate()).status).toBeGreaterThanOrEqual(500);
  expect(await readResource()).toBe("updated");
  const alias = await checkAlias({ harness, key, site, path, now, readResource });
  expect(
    (await harness.patch(`${path}/access`, { key, json: { accessLevel: "private" } })).status,
  ).toBe(200);
  await syncRoutes(harness.env, now + 12_000);
  expect(context.records.size).toBe(0);
  expect((await harness.delete(`${path}/domains/${alias.id}`, { key })).status).toBe(200);
  expect(
    (await harness.post(`${path}/domains`, { key, json: { fqdn: alias.hostname } })).status,
  ).toBe(409);
});
