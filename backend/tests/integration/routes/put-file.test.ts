import { expect, it } from "vitest";

import { sha256Hex } from "../../../lib/helpers/hash";
import { MAX_FILE_BYTES } from "../../../lib/services/files";
import { createFilesFixture } from "../../support/files-fixture";

it("stores the bytes, verifies a given hash and reports the new version totals", async () => {
  const { h: harness, owner, site } = await createFilesFixture();
  const hash = await sha256Hex("hello");
  const ok = await harness.put(`/api/sites/${site.id}/versions/0/files/pages/hello%20world.html`, {
    key: owner.key,
    body: "hello",
    headers: { "x-content-sha256": hash, "content-type": "text/plain" },
  });
  expect(ok.status).toBe(200);
  expect(ok.field("file")).toEqual({
    path: "pages/hello world.html",
    size: 5,
    contentType: "text/html; charset=utf-8",
    hash,
  });
  expect(ok.field("version")).toMatchObject({
    fileCount: 1,
    defaultPage: "pages/hello world.html",
  });
  const bad = await harness.put(`/api/sites/${site.id}/versions/0/files/x.txt`, {
    key: owner.key,
    body: "hello",
    headers: { "x-content-sha256": "0".repeat(64) },
  });
  expect(bad.status).toBe(400);
  expect(bad.field("error").code).toBe("hash_mismatch");
  expect(
    (await harness.get(`/api/sites/${site.id}/versions/0/files`, { key: owner.key })).field(
      "files",
    ),
  ).toHaveLength(1);
});

it("refuses unsafe and hidden paths and oversized bodies", async () => {
  const { h: harness, owner, site } = await createFilesFixture();
  const directory = `/api/sites/${site.id}/versions/0/files`;
  for (const name of ["a%2F..%2Fb.txt", ".env"]) {
    const refused = await harness.put(`${directory}/${name}`, { key: owner.key, body: "x" });
    expect(refused.status).toBe(400);
  }
  const big = await harness.put(`${directory}/big.bin`, {
    key: owner.key,
    body: new Uint8Array(MAX_FILE_BYTES + 1),
  });
  expect(big.status).toBe(413);
});

it("answers 401 with neither key nor token and 404 for foreign sites", async () => {
  const { h: harness, other, site } = await createFilesFixture();
  const path = `/api/sites/${site.id}/versions/0/files/a.txt`;
  expect((await harness.put(path, { body: "x" })).status).toBe(401);
  expect((await harness.put(path, { key: other.key, body: "x" })).status).toBe(404);
});
