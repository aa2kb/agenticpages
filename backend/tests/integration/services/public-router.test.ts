import { expect, it, vi } from "vitest";

import { validPath } from "../../../lib/hosting/router";
import type { Route } from "../../../lib/hosting/router";
import { createHostingFixture } from "../../support/hosting-fixture";

const route: Route = {
  workspaceId: "ws",
  driveId: "drive",
  siteId: "one",
  mode: "spa",
  visibility: "public",
  status: "active",
};
it("isolates hosts, ignores forwarding, shares aliases and handles HEAD, static directories and navigation", async () => {
  const { records, request, storage } = createHostingFixture();
  for (const harness of ["one", "other"]) {
    records.set(`host:${harness}.test`, JSON.stringify(route));
  }
  records.set("host:two.test", JSON.stringify({ ...route, siteId: "two", mode: "static" }));
  for (const id of ["one", "two"]) await storage.put(`ws/drive/${id}/assets/main.js`, id);
  await storage.put("ws/drive/one/index.html", "shell");
  await storage.put("ws/drive/two/about/index.html", "about");
  expect(await (await request("/assets/main.js?v=1", "other.test")).text()).toBe("one");
  expect(await (await request("/assets/main.js", "two.test")).text()).toBe("two");
  expect(await (await request("/settings")).text()).toBe("shell");
  expect((await request("/settings", "two.test")).status).toBe(404);
  expect(
    (await request("/settings", "one.test", { method: "GET", accept: "application/json" })).status,
  ).toBe(404);
  expect(await (await request("/about/", "two.test")).text()).toBe("about");
  const head = await request("/", "one.test", { method: "HEAD" });
  expect(await head.text()).toBe("");
  expect(Object.fromEntries(head.headers)).toEqual(
    Object.fromEntries((await request("/")).headers),
  );
  expect((await request("/", "one.test", { method: "POST" })).headers.get("allow")).toBe(
    "GET, HEAD",
  );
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
    `/${"x".repeat(1025)}`,
  ]) {
    expect((await request(path)).status, path).toBe(404);
  }
  expect(validPath("w/d/s/", "../foo")).toBe(false);
});
it("does not read storage on an invalid route and fails closed during outages", async () => {
  const { records, request, storage, kv } = createHostingFixture();
  const read = vi.spyOn(storage, "get");
  for (const bad of [
    null,
    { ...route, visibility: "private" },
    { ...route, status: "deleted" },
    { ...route, driveId: ".." },
  ]) {
    records.set("host:one.test", JSON.stringify(bad));
    expect((await request("/")).status).toBe(404);
  }
  expect(read).not.toHaveBeenCalled();
  kv.get.mockRejectedValueOnce(new Error("route lookup failed"));
  expect((await request("/")).status).toBe(503);
  records.set("host:one.test", JSON.stringify(route));
  read.mockRejectedValueOnce(new Error("storage unavailable"));
  const res = await request("/x");
  expect(res.status).toBe(503);
  expect(res.headers.get("cache-control")).toBe("no-store");
});
it("rejects symlinks and conflicting normalized paths in a ZIP", async () => {
  const { zipSync } = await import("fflate");
  const { extractZip } = await import("../../../lib/services/files");
  expect(() =>
    extractZip(zipSync({ link: [new Uint8Array([1]), { os: 3, attrs: 0o12_0777 << 16 }] })),
  ).toThrow(/links/);
  expect(() =>
    extractZip(zipSync({ "file.txt": new Uint8Array(), "./file.txt": new Uint8Array() })),
  ).toThrow(/Repeated/);
});
