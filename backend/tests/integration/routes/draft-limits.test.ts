import { sql } from "drizzle-orm";
import { expect, it, vi } from "vitest";

import { files } from "../../../db/schema";
import * as database from "../../../lib/helpers/db";
import { MAX_FILES_PER_VERSION } from "../../../lib/services/files";
import { createDraftFixture } from "../../support/draft-fixture";

it("rejects unauthorized, live, empty, invalid and conflicting transfers without partial writes", async () => {
  const { transfer, list, other, h: harness, key, url } = await createDraftFixture();
  const before = await list(1);
  expect((await transfer("file", "x", { action: "copy", version: 1, token: "" })).status).toBe(401);
  expect(
    (await transfer("file", "x", { action: "copy", version: 1, token: other.key })).status,
  ).toBe(404);
  expect((await transfer("file", "x", { action: "move", version: 0 })).status).toBe(409);
  await harness.post(`${url}/versions?empty=true`, { key });
  expect((await transfer("file", "x", { action: "copy", version: 2 })).status).toBe(409);
  for (const [from, to, status] of [
    ["file", "aXX/x", 409],
    ["file", "aXX", 409],
    ["a_%/", "aXX/", 409],
    ["a_%/", "file/x/", 409],
    ["a_%/", "a_%/deep/", 400],
    ["file", "file", 400],
    ["file", "../x", 400],
    ["file", "/x", 400],
    ["file", ".hidden", 400],
    ["a_%/", "folder", 400],
    ["a_%/", "x/".repeat(32), 400],
    ["gone/", "new/", 404],
  ] as const) {
    for (const action of ["move", "copy"]) {
      expect((await transfer(from, to, { action })).status, `${from} to ${to}`).toBe(status);
    }
  }
  expect(await list(1)).toEqual(before);
});

it("rechecks an occupied destination under the transaction lock", async () => {
  const { h: harness, transfer, draft, list } = await createDraftFixture();
  const original = database.transaction;
  vi.spyOn(database, "transaction").mockImplementationOnce(async (pool, work) => {
    await harness.db.insert(files).values({
      id: "fl_race",
      versionId: draft.id,
      path: "taken/x",
      hash: "race",
      size: 1,
      contentType: "text/plain",
    });
    return original(pool, work);
  });
  expect((await transfer("a_%/", "taken/")).status).toBe(409);
  expect((await list(1)).version.defaultPage).toBe("a_%/index.html");
  expect((await list(1)).files).toHaveLength(5);
});

it("enforces the cap for copies and permits large moves at the cap", async () => {
  const { h: harness, transfer, draft } = await createDraftFixture();
  await harness.db
    .execute(sql`with recursive n(i) as (select 1 union all select i+1 from n where i < ${MAX_FILES_PER_VERSION - 4})
      insert into files (id, version_id, path, hash, size, content_type, created_at)
      select 'fl_' || i, ${draft.id}, 'folder/file' || i, 'test', 1, 'text/plain', 0 from n`);
  expect((await transfer("file", "copy", { action: "copy" })).status).toBe(413);
  expect((await transfer("folder/", "renamed/")).field("version").fileCount).toBe(
    MAX_FILES_PER_VERSION,
  );
});
