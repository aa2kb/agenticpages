import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { FakeR2 } from "../support/env";
import { makeHarness } from "../support/helpers";
import { serve, validPath, type Route } from "../../lib/hosting/router";
import { syncRoutes } from "../../lib/hosting/sync";
import { makeCover, coverKey } from "../../lib/services/covers";
import { verifySiteDomains } from "../../lib/services/domains";

function fixture() {
  const storage = new FakeR2();
  const records = new Map<string, string>();
  const kv = {
    put: vi.fn(async (key: string, value: string) => {
      records.set(key, value);
    }),
    delete: vi.fn(async (key: string) => {
      records.delete(key);
    }),
    get: vi.fn(async (key: string) => JSON.parse(records.get(key) ?? "null")),
  };
  const env = { SITES: storage as unknown as R2Bucket, ROUTES: kv as unknown as KVNamespace };
  const request = (path: string, host = "one.test", method = "GET", accept = "text/html") =>
    serve(new Request("https://" + host + path, { method, headers: { accept, "x-forwarded-host": "two.test" } }), env);
  return { env, storage, records, kv, request };
}
describe("Independent public router", () => {
  const route: Route = { workspaceId: "ws", driveId: "drive", siteId: "one", mode: "spa", visibility: "public", status: "active" };
  it("isolates hosts, ignores forwarding, shares aliases and handles HEAD, static directories and navigation", async () => {
    const { records, request, storage } = fixture();
    for (const h of ["one", "other"]) records.set("host:" + h + ".test", JSON.stringify(route));
    records.set("host:two.test", JSON.stringify({ ...route, siteId: "two", mode: "static" }));
    for (const id of ["one", "two"]) await storage.put("ws/drive/" + id + "/assets/main.js", id);
    await storage.put("ws/drive/one/index.html", "shell");
    await storage.put("ws/drive/two/about/index.html", "about");
    expect(await (await request("/assets/main.js?v=1", "other.test")).text()).toBe("one");
    expect(await (await request("/assets/main.js", "two.test")).text()).toBe("two");
    expect(await (await request("/settings")).text()).toBe("shell");
    expect((await request("/settings", "two.test")).status).toBe(404);
    expect((await request("/settings", "one.test", "GET", "application/json")).status).toBe(404);
    expect(await (await request("/about/", "two.test")).text()).toBe("about");
    const head = await request("/", "one.test", "HEAD");
    expect(await head.text()).toBe("");
    expect(Object.fromEntries(head.headers)).toEqual(Object.fromEntries((await request("/")).headers));
    expect((await request("/", "one.test", "POST")).headers.get("allow")).toBe("GET, HEAD");
    for (const path of [
      "/assets/missing",
      "/api",
      "/api/users",
      "/missing.js",
      "/x%2Fy",
      "/%5C",
      "/%00",
      "/%252f",
      "/.env",
      "/a//b",
      "/a%2Ejs",
      "/" + "x".repeat(1025),
    ])
      expect((await request(path)).status, path).toBe(404);
    expect(validPath("w/d/s/", "../foo")).toBe(false);
  });
  it("does not read storage on an invalid route and fails closed during outages", async () => {
    const { records, request, storage, kv } = fixture();
    const read = vi.spyOn(storage, "get");
    for (const bad of [null, { ...route, visibility: "private" }, { ...route, status: "deleted" }, { ...route, driveId: ".." }]) {
      records.set("host:one.test", JSON.stringify(bad));
      expect((await request("/")).status).toBe(404);
    }
    expect(read).not.toHaveBeenCalled();
    kv.get.mockRejectedValueOnce(new Error());
    expect((await request("/")).status).toBe(503);
    records.set("host:one.test", JSON.stringify(route));
    read.mockRejectedValueOnce(new Error());
    const res = await request("/x");
    expect(res.status).toBe(503);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});
it("publishes last, retains the old page on failure, retries KV, checks both DNS records and revokes both aliases", async () => {
  const f = fixture();
  const h = makeHarness({ PUBLISHED_SITES: f.env.SITES, ROUTES: f.env.ROUTES });
  await h.env.DB.exec(readFileSync(new URL("../../lib/hosting/staging.sql", import.meta.url), "utf8"));
  const { key } = await h.user();
  const create = await h.call("POST", "/api/sites", { key, json: { subdomain: "hello-demo", accessLevel: "public" } });
  expect(create.status).toBe(201);
  const site = create.data.site;
  const path = "/api/sites/" + site.id;
  const upload = async (html: string, asset = false) => {
    const form = new FormData();
    form.append("files", new File([html], "index.html"));
    if (asset) form.append("files", new File(["body{}"], "assets/main.12345678.css"));
    expect((await h.call("POST", path + "/versions/0/upload", { key, body: form })).status).toBe(200);
  };
  const activate = () => h.call("PUT", path + "/active-version", { key, json: { version: 0 } });
  await upload("hello");
  const live = await activate();
  expect(live.status, JSON.stringify(live.data)).toBe(200);
  const now = Date.now() + 100;
  f.kv.put.mockRejectedValueOnce(new Error("throttle"));
  await syncRoutes(h.env, now);
  expect(f.records.size).toBe(0);
  await syncRoutes(h.env, now + 4000);
  const read = async (host = "hello-demo.agenticpages.test") => await (await f.request("/", host)).text();
  expect(await read()).toBe("hello");
  await upload("updated");
  expect((await activate()).status).toBe(200);
  await syncRoutes(h.env, now + 6000);
  expect(f.kv.put).toHaveBeenCalledTimes(2);
  expect(await read()).toBe("updated");
  await upload("interrupted", true);
  vi.spyOn(f.storage, "put").mockRejectedValueOnce(new Error("simulated storage outage"));
  expect((await activate()).status).toBeGreaterThanOrEqual(500);
  expect(await read()).toBe("updated");
  const added = await h.call("POST", path + "/domains", { key, json: { fqdn: "demo.example.org" } });
  expect(added.status).toBe(201);
  const alias = added.data.domain;
  const dns = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    const txt = url.searchParams.get("type") === "TXT";
    return Response.json({
      Status: 0,
      Answer: [
        {
          type: txt ? 16 : 5,
          name: url.searchParams.get("name"),
          data: txt ? '"agenticpages=' + alias.id + '"' : h.env.SAAS_CNAME_TARGET + ".",
        },
      ],
    });
  });
  for (let i = 0; i < 4; i++) await verifySiteDomains({ db: h.db, env: h.env, fetch: dns as typeof fetch }, site.id);
  await syncRoutes(h.env, now + 9000);
  expect(await read(alias.hostname)).toBe("updated");
  expect(dns).toHaveBeenCalledTimes(2);
  expect((await h.call("PATCH", path + "/access", { key, json: { accessLevel: "private" } })).status).toBe(200);
  await syncRoutes(h.env, now + 12000);
  expect(f.records.size).toBe(0);
  expect((await h.call("DELETE", path + "/domains/" + alias.id, { key })).status).toBe(200);
  expect((await h.call("POST", path + "/domains", { key, json: { fqdn: alias.hostname } })).status).toBe(409);
});
it("requests only title art after opt-in and stores the result privately", async () => {
  const h = makeHarness({ COVER_API_KEY: "mock" });
  const send = vi.fn(async () => Response.json({ data: [{ b64_json: "iVBORw0KGgo=" }] }));
  const site = { id: "st_private", name: "Sample" };
  await makeCover(h.env, site, send);
  expect(send).not.toHaveBeenCalled();
  h.env.COVER_GENERATION = "enabled";
  await makeCover(h.env, site, send);
  expect(JSON.stringify(send.mock.calls)).toContain("Sample");
  expect(JSON.stringify(send.mock.calls)).not.toContain(site.id);
  expect(await h.env.SITES.head(coverKey(site.id))).toBeTruthy();
});

it("rejects symlinks and conflicting normalized paths in a ZIP", async () => {
  const { zipSync } = await import("fflate");
  const { extractZip } = await import("../../lib/services/files");
  expect(() => extractZip(zipSync({ link: [new Uint8Array([1]), { os: 3, attrs: 0o120777 << 16 }] }))).toThrow(/links/);
  expect(() => extractZip(zipSync({ "file.txt": new Uint8Array(), "./file.txt": new Uint8Array() }))).toThrow(/Repeated/);
});

it.each([false, true])("publishes an edit from the live copy, rejecting concurrent stale edits (router %s)", async (router) => {
  const f = fixture();
  const h = makeHarness(router ? { PUBLISHED_SITES: f.env.SITES, ROUTES: f.env.ROUTES } : {});
  if (router) await h.env.DB.exec(readFileSync(new URL("../../lib/hosting/staging.sql", import.meta.url), "utf8"));
  const { key } = await h.user();
  const created = await h.call("POST", "/api/sites", { key, json: { subdomain: "edit-demo", accessLevel: "public" } });
  const path = "/api/sites/" + created.data.site.id;
  const upload = async (version: number, html: string) => {
    const body = new FormData();
    body.append("files", new File([html], "index.html"));
    body.append("files", new File(["body{}"], "assets/main.12345678.css"));
    expect((await h.call("POST", path + "/versions/" + version + "/upload", { key, body })).status).toBe(200);
  };
  const activate = (version: number, expectedActive?: number) =>
    h.call("PUT", path + "/active-version", { key, json: { version, expectedActive } });
  const copy = (baseVersion: number) => h.call("POST", path + "/versions?baseVersion=" + baseVersion, { key });
  await upload(0, "old");
  expect((await activate(0)).status).toBe(200);
  if (router) await syncRoutes(h.env);
  expect((await copy(0)).status).toBe(201);
  await upload(1, "first");
  expect((await copy(0)).status).toBe(201);
  await upload(2, "second");
  const results = await Promise.all([activate(1, 0), activate(2, 0)]);
  expect(results.map((r) => r.status).sort(), JSON.stringify(results.map((r) => r.data.error?.message))).toEqual([200, 409]);
  const winner = results[0]!.status === 200 ? 1 : 2;
  expect((await copy(0)).status).toBe(409);
  expect((await copy(winner)).status).toBe(201);
  const removed = await h.call("DELETE", path + "/versions/3/files", { key, json: { path: "assets/main.12345678.css" } });
  expect(removed.status).toBe(200);
  expect((await activate(3, winner)).status).toBe(200);
  const list = await h.call("GET", path + "/versions/3/files", { key });
  expect(list.data.files.map((item: { path: string }) => item.path)).toEqual(["index.html"]);
  if (router) {
    expect(await (await f.request("/", "edit-demo.agenticpages.test")).text()).toBe(winner === 1 ? "first" : "second");
    await syncRoutes(h.env, Date.now() + 2000);
    expect(f.kv.put).toHaveBeenCalledTimes(1);
  }
});
