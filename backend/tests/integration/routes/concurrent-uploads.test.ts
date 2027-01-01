import { eq, sql } from "drizzle-orm";
import { expect, it } from "vitest";

import { sessions, versions } from "../../../db/schema";
import { sha256Hex } from "../../../lib/helpers/hash";
import { MAX_FILES_PER_VERSION } from "../../../lib/services/files";
import { createFilesFixture } from "../../support/files-fixture";
import type { TestResponse } from "../../support/harness";
import { required } from "../../support/required";
import { sortedCopy } from "../../support/sorted-copy";

const local = (url: string): string => url.replace("https://app.agenticpages.test", "");

it("accepts concurrent console uploads and retries without dropping the session write checks", async () => {
  const { h: harness, site, owner } = await createFilesFixture();
  const cookie = "console-upload-test";
  await harness.db.insert(sessions).values({
    id: await sha256Hex(cookie),
    userId: owner.user.id,
    expiresAt: new Date(Date.now() + 3_600_000),
  });
  const browser = { cookie: `__Host-ap_session=${cookie}`, origin: harness.env.APP_URL };
  const headers = { ...browser, "x-ap-csrf": "1" };
  const base = `/api/sites/${site.id}/versions/0`;
  const paths = ["app.js", "index.html", "css/site.css"];
  const signed = await harness.post(`${base}/presign`, {
    headers,
    json: { files: paths.map((path) => ({ path })) },
  });
  expect(signed.status).toBe(200);
  const putFile = (i: number, proof: Record<string, string>): Promise<TestResponse> =>
    harness.put(local(required(signed.field("urls")[i]).url), {
      headers: proof,
      body: paths[i],
    });
  expect((await putFile(0, browser)).status).toBe(403);
  expect((await putFile(0, { ...headers, origin: "https://other.agenticpages.test" })).status).toBe(
    403,
  );
  const results = await Promise.all(paths.map((_, i) => putFile(i, headers)));
  expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
  expect(results[0]!.field("file").contentType).toMatch(/^text\/javascript/);
  // Simulate a lost acknowledgement. The signed URL alone also works without a cookie.
  expect((await putFile(0, {})).status).toBe(200);
  const listed = await harness.get(`${base}/files`, { headers });
  expect(listed.field("files").map((f) => f.path)).toEqual(sortedCopy(paths));
  expect(listed.field("version")).toMatchObject({
    fileCount: 3,
    totalSize: paths.join("").length,
    defaultPage: "index.html",
  });
});

it("never registers a file and a directory at the same path during parallel PUTs", async () => {
  const { h: harness, owner, site } = await createFilesFixture();
  const base = `/api/sites/${site.id}/versions/0/files`;
  const results = await Promise.all(
    ["js", "js/app.js"].map((path) =>
      harness.put(`${base}/${path}`, { key: owner.key, body: path }),
    ),
  );
  expect(sortedCopy(results.map((r) => r.status))).toEqual([200, 400]);
  expect(results.find((r) => r.status === 400)?.field("error").code).toBe("path_conflict");
  expect((await harness.get(base, { key: owner.key })).field("version").fileCount).toBe(1);
});

it("allows one last addition and exact replacements at the limit under concurrent PUTs", async () => {
  const { h: harness, owner, site } = await createFilesFixture();
  const [draft] = await harness.db.select().from(versions).where(eq(versions.siteId, site.id));
  await harness.db
    .execute(sql`with recursive n(i) as (select 1 union all select i+1 from n where i < ${MAX_FILES_PER_VERSION - 1})
      insert into files (id, version_id, path, hash, size, content_type, created_at)
      select 'fl_' || i, ${draft!.id}, 'file' || i, 'test', 1, 'text/plain', 0 from n`);
  const putFile = (path: string): Promise<TestResponse> =>
    harness.put(`/api/sites/${site.id}/versions/0/files/${path}`, {
      key: owner.key,
      body: path,
    });
  const results = await Promise.all(
    ["app.js", "nested/app.js", "app.js.map"].map((path) => putFile(path)),
  );
  expect(sortedCopy(results.map((r) => r.status))).toEqual([200, 413, 413]);
  const replacement = await putFile("file1");
  expect(replacement.status).toBe(200);
  expect(replacement.field("version").fileCount).toBe(MAX_FILES_PER_VERSION);
});
