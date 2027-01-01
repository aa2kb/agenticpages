import { expect, it } from "vitest";

import { createFilesFixture } from "../../support/files-fixture";
import type { TestResponse, TestUser, Harness } from "../../support/harness";

async function createPreviewFixture(): Promise<{
  harness: Harness;
  other: TestUser;
  base: string;
  key: string;
  file: string;
  getResource: (version: number, path?: string, token?: string) => Promise<TestResponse>;
  html: string;
  draft: number;
}> {
  const { h: harness, owner, other, site, upload } = await createFilesFixture();
  const base = `/api/sites/${site.id}`;
  const file = "slides/one + two.html";
  const key = owner.key;
  const getResource = (version: number, path = file, token = key): Promise<TestResponse> =>
    harness.get(`${base}/versions/${version}/files/preview?path=${encodeURIComponent(path)}`, {
      key: token,
    });
  const html = "<!doctype html><title>Original</title>";
  await upload(key, [
    [file, html],
    ["file.json", "{}"],
  ]);
  const draft = (await harness.post(`${base}/versions?baseVersion=0`, { key })).field(
    "version",
  ).version;
  await upload(key, [[file, "draft"]], draft);
  return { harness, other, base, key, file, getResource, html, draft };
}
it("streams only the specified version, never active content inline, and requires edit access", async () => {
  const { harness, other, base, key, file, getResource, html, draft } =
    await createPreviewFixture();
  const res = await getResource(0);
  expect(res.status).toBe(200);
  expect(res.data).toBe(html);
  expect(res.headers.get("content-type")).toBe("application/octet-stream");
  expect(res.headers.get("content-disposition")).toBe("attachment");
  expect(res.headers.get("cache-control")).toContain("no-store");
  expect(res.headers.get("content-security-policy")).toContain("sandbox");
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  expect((await getResource(draft)).data).toBe("draft");
  expect((await getResource(12_345)).status).toBe(404);
  expect((await getResource(0, "nope")).status).toBe(404);
  expect((await getResource(0, "../index.html")).status).toBe(400);
  expect((await getResource(0, ".env")).status).toBe(404);
  expect((await harness.get(`${base}/versions/0/files/preview?path=index.html`)).status).toBe(401);
  const different = (await harness.post("/api/sites", { key, json: { name: "Different" } })).field(
    "site",
  ).id;
  expect(
    (
      await harness.get(
        `/api/sites/${different}/versions/0/files/preview?path=${encodeURIComponent(file)}`,
        { key },
      )
    ).status,
  ).toBe(404);
  expect((await getResource(0, file, other.key)).status).toBe(404);
  expect(
    (await harness.patch(`${base}/access`, { key, json: { accessLevel: "public" } })).status,
  ).toBe(200);
  expect((await getResource(0, file, other.key)).status).toBe(404);
});
