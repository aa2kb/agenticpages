import { eq, sql } from "drizzle-orm";
import { zipSync, strToU8 } from "fflate";
import { describe, expect, it, vi } from "vitest";

import { files, sessions, versions } from "../../db/schema";
import * as database from "../../lib/helpers/db";
import { sha256Hex, signToken } from "../../lib/helpers/hash";
import { MAX_FILE_BYTES, MAX_FILES_PER_VERSION } from "../../lib/services/files";
import { blobKey } from "../../lib/services/sites";
import { makeHarness } from "../support/helpers";

async function setup() {
  const h = makeHarness();
  const owner = await h.user("owner@example.com");
  const other = await h.user("other@example.com");
  const admin = await h.user("admin@example.com");
  const site = (
    await h.call("POST", "/api/sites", { key: owner.key, json: { subdomain: "files-site" } })
  ).data.site as { id: string };
  const upload = (key: string, parts: [string, string | Uint8Array, string?][], version = 0) => {
    const form = new FormData();
    for (const [name, data, type] of parts) {
      form.append("files", new File([data as BlobPart], name, type ? { type } : undefined));
    }
    return h.call("POST", `/api/sites/${site.id}/versions/${version}/upload`, { key, body: form });
  };
  return { h, owner, other, admin, site, upload };
}

describe("file previews", () => {
  it("streams only the specified version, never active content inline, and requires edit access", async () => {
    const { h, owner, other, site, upload } = await setup();
    const base = `/api/sites/${site.id}`;
    const file = "slides/one + two.html";
    const key = owner.key;
    const get = (version: number, path = file, token = key) =>
      h.call("GET", `${base}/versions/${version}/files/preview?path=${encodeURIComponent(path)}`, {
        key: token,
      });
    const html = "<!doctype html><title>Original</title>";
    await upload(key, [
      [file, html],
      ["file.json", "{}"],
    ]);
    const draft = (await h.call("POST", `${base}/versions?baseVersion=0`, { key })).data.version
      .version;
    await upload(key, [[file, "draft"]], draft);
    const res = await get(0);
    expect(res.status).toBe(200);
    expect(res.data).toBe(html);
    expect(res.headers.get("content-type")).toBe("application/octet-stream");
    expect(res.headers.get("content-disposition")).toBe("attachment");
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect((await get(draft)).data).toBe("draft");
    expect((await get(12_345)).status).toBe(404);
    expect((await get(0, "nope")).status).toBe(404);
    expect((await get(0, "../index.html")).status).toBe(400);
    expect((await get(0, ".env")).status).toBe(404);
    expect((await h.call("GET", `${base}/versions/0/files/preview?path=index.html`)).status).toBe(
      401,
    );
    const different = (await h.call("POST", "/api/sites", { key, json: { name: "Different" } }))
      .data.site.id;
    expect(
      (
        await h.call(
          "GET",
          `/api/sites/${different}/versions/0/files/preview?path=${encodeURIComponent(file)}`,
          { key },
        )
      ).status,
    ).toBe(404);
    expect((await get(0, file, other.key)).status).toBe(404);
    expect(
      (await h.call("PATCH", `${base}/access`, { key, json: { accessLevel: "public" } })).status,
    ).toBe(200);
    expect((await get(0, file, other.key)).status).toBe(404);
  });
});

describe("multipart upload", () => {
  it("copies only the live version, merges exact paths, refuses collisions and keeps rollback intact", async () => {
    const { h, owner, site, upload } = await setup();
    const key = owner.key;
    const url = `/api/sites/${site.id}`;
    await upload(key, [
      ["index.html", "home"],
      ["images/logo.svg", "old"],
      ["images/keep.svg", "keep"],
      ["archive/logo.svg", "archive"],
    ]);
    const draft = async () =>
      (await h.call("POST", `${url}/versions?baseVersion=0`, { key })).data.version.version;
    const interrupted = await draft();
    await upload(key, [["partial.svg", "partial"]], interrupted);
    const v = await draft();
    expect((await upload(key, [["images", "collision"]], v)).status).toBe(400);
    expect((await upload(key, [["index.html/x", "collision"]], v)).status).toBe(400);
    const merged = await upload(
      key,
      [
        ["images/logo.svg", "new"],
        ["images/icons/star.svg", "star"],
      ],
      v,
    );
    expect(merged.data.version.fileCount).toBe(5);
    const activate = (version: number, expectedActive: number) =>
      h.call("PUT", `${url}/active-version`, { key, json: { version, expectedActive } });
    expect((await activate(v, 0)).status).toBe(200);
    expect((await activate(interrupted, 0)).status).toBe(409);
    const read = async (n: number) =>
      Object.fromEntries(
        (await h.call("GET", `${url}/versions/${n}/files`, { key })).data.files.map(
          (f: { path: string; hash: string }) => [f.path, f.hash],
        ),
      );
    expect(await read(v)).toEqual({
      "index.html": await sha256Hex("home"),
      "images/logo.svg": await sha256Hex("new"),
      "images/keep.svg": await sha256Hex("keep"),
      "archive/logo.svg": await sha256Hex("archive"),
      "images/icons/star.svg": await sha256Hex("star"),
    });
    expect((await activate(0, v)).status).toBe(200);
    expect((await read(0))["images/logo.svg"]).toBe(await sha256Hex("old"));
  });

  it("stores files in R2 and PostgreSQL, detects the default page and keeps totals right", async () => {
    const { h, owner, site, upload } = await setup();
    const res = await upload(owner.key, [
      ["index.html", "<h1>Hello</h1>", "text/html"],
      ["css/site.css", "body{}"],
      ["data.bin", "xx", "application/x-custom"],
    ]);
    expect(res.status).toBe(200);
    expect(res.data.version).toMatchObject({
      version: 0,
      fileCount: 3,
      totalSize: 14 + 6 + 2,
      defaultPage: "index.html",
    });
    const css = res.data.files.find((f: any) => f.path === "css/site.css");
    expect(css).toMatchObject({
      contentType: "text/css; charset=utf-8",
      size: 6,
      hash: await sha256Hex("body{}"),
    });
    expect(res.data.files.find((f: any) => f.path === "data.bin").contentType).toBe(
      "application/x-custom",
    );
    expect(await h.env.SITES.head(blobKey(site.id, css.hash))).toBeTruthy();
    const list = await h.call("GET", `/api/sites/${site.id}/versions/0/files`, { key: owner.key });
    expect(list.data.files.map((f: any) => f.path)).toEqual([
      "css/site.css",
      "data.bin",
      "index.html",
    ]);
  });

  it("replaces a file with the same path and recounts", async () => {
    const { owner, upload } = await setup();
    await upload(owner.key, [["index.html", "one"]]);
    const res = await upload(owner.key, [["index.html", "three"]]);
    expect(res.data.version).toMatchObject({ fileCount: 1, totalSize: 5 });
  });

  it("falls back to the first html, then a pdf, for the default page", async () => {
    const { owner, upload } = await setup();
    expect(
      (
        await upload(owner.key, [
          ["b.html", "b"],
          ["a.html", "a"],
        ])
      ).data.version.defaultPage,
    ).toBe("a.html");
  });

  it("unpacks a zip, skips hidden entries and removes a shared top folder", async () => {
    const { owner, upload } = await setup();
    const zip = zipSync({
      "site/index.html": strToU8("<p>x</p>"),
      "site/img/a.png": new Uint8Array([1, 2, 3]),
      "site/.env": strToU8("SECRET=1"),
      "__MACOSX/site/._index.html": strToU8("junk"),
    });
    const res = await upload(owner.key, [["site.zip", zip, "application/zip"]]);
    expect(res.status).toBe(200);
    expect(res.data.files.map((f: any) => f.path).sort()).toEqual(["img/a.png", "index.html"]);
    expect(res.data.skipped.sort()).toEqual(["__MACOSX/site/._index.html", "site/.env"]);
    expect(res.data.version.defaultPage).toBe("index.html");
  });

  it("keeps the folder when the zip has files at the root", async () => {
    const { owner, upload } = await setup();
    const res = await upload(owner.key, [
      ["s.zip", zipSync({ "index.html": strToU8("a"), "docs/a.html": strToU8("b") })],
    ]);
    expect(res.data.files.map((f: any) => f.path).sort()).toEqual(["docs/a.html", "index.html"]);
  });

  it("rejects a broken zip, no files, hidden-only uploads and unsafe paths", async () => {
    const { h, owner, site, upload } = await setup();
    expect((await upload(owner.key, [["bad.zip", "not a zip"]])).data.error.code).toBe(
      "invalid_zip",
    );
    expect((await upload(owner.key, [[".env", "x"]])).data.error.code).toBe("no_files");
    expect((await upload(owner.key, [["../evil.html", "x"]])).status).toBe(400);
    const empty = await h.call("POST", `/api/sites/${site.id}/versions/0/upload`, {
      key: owner.key,
      body: new FormData(),
    });
    expect(empty.status).toBe(400);
    expect(
      (
        await h.call("POST", `/api/sites/${site.id}/versions/0/upload`, {
          key: owner.key,
          json: {},
        })
      ).status,
    ).toBe(400);
  });

  it("enforces the 100 files and 50 MB limits with 413", async () => {
    const { owner, upload } = await setup();
    const many = Array.from({ length: 101 }, (_, i) => [`f${i}.txt`, "x"] as [string, string]);
    const res = await upload(owner.key, many);
    expect(res.status).toBe(413);
    expect(res.data.error.code).toBe("too_many_files");
    const big = await upload(owner.key, [["big.bin", new Uint8Array(MAX_FILE_BYTES + 1)]]);
    expect(big.status).toBe(413);
    expect(big.data.error.code).toBe("file_too_large");
    const hundred = await upload(owner.key, many.slice(0, 100));
    expect(hundred.status).toBe(200);
    expect(hundred.data.version.fileCount).toBe(100);
  });

  it("is off limits to other users and to missing versions", async () => {
    const { owner, other, admin, upload } = await setup();
    expect((await upload(other.key, [["a.html", "x"]])).status).toBe(404);
    expect((await upload(owner.key, [["a.html", "x"]], 9)).status).toBe(404);
    expect((await upload(admin.key, [["a.html", "x"]])).status).toBe(200);
  });
});

describe("single-file PUT", () => {
  it("stores the bytes, verifies a given hash and reports the new version totals", async () => {
    const { h, owner, site } = await setup();
    const hash = await sha256Hex("hello");
    const ok = await h.call(
      "PUT",
      `/api/sites/${site.id}/versions/0/files/pages/hello%20world.html`,
      {
        key: owner.key,
        body: "hello",
        headers: { "x-content-sha256": hash, "content-type": "text/plain" },
      },
    );
    expect(ok.status).toBe(200);
    expect(ok.data.file).toEqual({
      path: "pages/hello world.html",
      size: 5,
      contentType: "text/html; charset=utf-8",
      hash,
    });
    expect(ok.data.version).toMatchObject({ fileCount: 1, defaultPage: "pages/hello world.html" });
    const bad = await h.call("PUT", `/api/sites/${site.id}/versions/0/files/x.txt`, {
      key: owner.key,
      body: "hello",
      headers: { "x-content-sha256": "0".repeat(64) },
    });
    expect(bad.status).toBe(400);
    expect(bad.data.error.code).toBe("hash_mismatch");
    expect(
      (await h.call("GET", `/api/sites/${site.id}/versions/0/files`, { key: owner.key })).data
        .files,
    ).toHaveLength(1);
  });

  it("refuses unsafe and hidden paths and oversized bodies", async () => {
    const { h, owner, site } = await setup();
    expect(
      (
        await h.call("PUT", `/api/sites/${site.id}/versions/0/files/a%2F..%2Fb.txt`, {
          key: owner.key,
          body: "x",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await h.call("PUT", `/api/sites/${site.id}/versions/0/files/.env`, {
          key: owner.key,
          body: "x",
        })
      ).status,
    ).toBe(400);
    const big = await h.call("PUT", `/api/sites/${site.id}/versions/0/files/big.bin`, {
      key: owner.key,
      body: new Uint8Array(MAX_FILE_BYTES + 1),
    });
    expect(big.status).toBe(413);
  });

  it("answers 401 with neither key nor token and 404 for foreign sites", async () => {
    const { h, other, site } = await setup();
    expect(
      (await h.call("PUT", `/api/sites/${site.id}/versions/0/files/a.txt`, { body: "x" })).status,
    ).toBe(401);
    expect(
      (
        await h.call("PUT", `/api/sites/${site.id}/versions/0/files/a.txt`, {
          key: other.key,
          body: "x",
        })
      ).status,
    ).toBe(404);
  });
});

describe("presigned upload URLs", () => {
  async function presigned(path = "index.html") {
    const s = await setup();
    const res = await s.h.call("POST", `/api/sites/${s.site.id}/versions/0/presign`, {
      key: s.owner.key,
      json: { files: [{ path }, { path: "dir/b.txt" }] },
    });
    return { ...s, res };
  }
  const local = (url: string) => url.replace("https://app.agenticpages.test", "");

  it("accepts concurrent console uploads and retries without dropping the session write checks", async () => {
    const { h, site, owner } = await setup();
    const cookie = "console-upload-test";
    await h.db.insert(sessions).values({
      id: await sha256Hex(cookie),
      userId: owner.user.id,
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    const browser = { cookie: `__Host-ap_session=${cookie}`, origin: h.env.APP_URL };
    const headers = { ...browser, "x-ap-csrf": "1" };
    const base = `/api/sites/${site.id}/versions/0`;
    const paths = ["app.js", "index.html", "css/site.css"];
    const signed = await h.call("POST", `${base}/presign`, {
      headers,
      json: { files: paths.map((path) => ({ path })) },
    });
    expect(signed.status).toBe(200);
    const put = (i: number, proof: Record<string, string>) =>
      h.call("PUT", local(signed.data.urls[i].url), { headers: proof, body: paths[i] });
    expect((await put(0, browser)).status).toBe(403);
    expect((await put(0, { ...headers, origin: "https://other.agenticpages.test" })).status).toBe(
      403,
    );
    const results = await Promise.all(paths.map((_, i) => put(i, headers)));
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(results[0]!.data.file.contentType).toMatch(/^text\/javascript/);
    // Simulate a lost acknowledgement. The signed URL alone also works without a cookie.
    expect((await put(0, {})).status).toBe(200);
    const listed = await h.call("GET", `${base}/files`, { headers });
    expect(listed.data.files.map((f: { path: string }) => f.path)).toEqual([...paths].sort());
    expect(listed.data.version).toMatchObject({
      fileCount: 3,
      totalSize: paths.join("").length,
      defaultPage: "index.html",
    });
  });

  it("never registers a file and a directory at the same path during parallel PUTs", async () => {
    const { h, owner, site } = await setup();
    const base = `/api/sites/${site.id}/versions/0/files`;
    const results = await Promise.all(
      ["js", "js/app.js"].map((path) =>
        h.call("PUT", `${base}/${path}`, { key: owner.key, body: path }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
    expect(results.find((r) => r.status === 400)?.data.error.code).toBe("path_conflict");
    expect((await h.call("GET", base, { key: owner.key })).data.version.fileCount).toBe(1);
  });

  it("allows one last addition and exact replacements at the limit under concurrent PUTs", async () => {
    const { h, owner, site } = await setup();
    const [draft] = await h.db.select().from(versions).where(eq(versions.siteId, site.id));
    await h.db
      .execute(sql`with recursive n(i) as (select 1 union all select i+1 from n where i < ${MAX_FILES_PER_VERSION - 1})
      insert into files (id, version_id, path, hash, size, content_type, created_at)
      select 'fl_' || i, ${draft!.id}, 'file' || i, 'test', 1, 'text/plain', 0 from n`);
    const put = (path: string) =>
      h.call("PUT", `/api/sites/${site.id}/versions/0/files/${path}`, {
        key: owner.key,
        body: path,
      });
    const results = await Promise.all(["app.js", "nested/app.js", "app.js.map"].map(put));
    expect(results.map((r) => r.status).sort()).toEqual([200, 413, 413]);
    const replacement = await put("file1");
    expect(replacement.status).toBe(200);
    expect(replacement.data.version.fileCount).toBe(MAX_FILES_PER_VERSION);
  });

  it("hands out signed PUT URLs that work without any other credentials", async () => {
    const { h, res, site } = await presigned();
    expect(res.status).toBe(200);
    expect(res.data.urls).toHaveLength(2);
    const first = res.data.urls[0];
    expect(first).toMatchObject({ path: "index.html", method: "PUT" });
    expect(first.url).toContain(`/api/sites/${site.id}/versions/0/files/index.html?token=`);
    const put = await h.call("PUT", local(first.url), { body: "<p>signed</p>" });
    expect(put.status).toBe(200);
    expect(put.data.file.path).toBe("index.html");
    const nested = await h.call("PUT", local(res.data.urls[1].url), { body: "nested" });
    expect(nested.data.file.path).toBe("dir/b.txt");
  });

  it("rejects a token used for another path, version, site or after it expired", async () => {
    const { h, res, site, other } = await presigned();
    const token = new URL(res.data.urls[0].url).searchParams.get("token")!;
    expect(
      (
        await h.call("PUT", `/api/sites/${site.id}/versions/0/files/other.html?token=${token}`, {
          body: "x",
        })
      ).status,
    ).toBe(401);
    await h.call("POST", `/api/sites/${site.id}/versions`, {
      key: (await h.user("owner@example.com")).key,
    });
    expect(
      (
        await h.call("PUT", `/api/sites/${site.id}/versions/1/files/index.html?token=${token}`, {
          body: "x",
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await h.call(
          "PUT",
          `/api/sites/st_other0000000000/versions/0/files/index.html?token=${token}`,
          { body: "x" },
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await h.call("PUT", `/api/sites/${site.id}/versions/0/files/index.html?token=garbage`, {
          body: "x",
        })
      ).status,
    ).toBe(401);
    const expired = await signToken(h.env.TOKEN_ENCRYPTION_KEY!, {
      s: site.id,
      v: 0,
      p: "index.html",
      exp: Date.now() - 1000,
    });
    expect(
      (
        await h.call("PUT", `/api/sites/${site.id}/versions/0/files/index.html?token=${expired}`, {
          body: "x",
        })
      ).status,
    ).toBe(401);
    const forged = await signToken("another-secret", {
      s: site.id,
      v: 0,
      p: "index.html",
      exp: Date.now() + 60_000,
    });
    expect(
      (
        await h.call("PUT", `/api/sites/${site.id}/versions/0/files/index.html?token=${forged}`, {
          body: "x",
        })
      ).status,
    ).toBe(401);
    expect(other).toBeTruthy();
  });

  it("stops a token once the site is deleted", async () => {
    const { h, res, owner, site } = await presigned();
    await h.call("DELETE", `/api/sites/${site.id}`, { key: owner.key });
    expect((await h.call("PUT", local(res.data.urls[0].url), { body: "x" })).status).toBe(404);
  });

  it("limits the request to 100 files, needs access and a configured key", async () => {
    const { h, owner, other, site } = await setup();
    const paths = Array.from({ length: 101 }, (_, i) => ({ path: `f${i}.txt` }));
    expect(
      (
        await h.call("POST", `/api/sites/${site.id}/versions/0/presign`, {
          key: owner.key,
          json: { files: paths },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await h.call("POST", `/api/sites/${site.id}/versions/0/presign`, {
          key: other.key,
          json: { files: [{ path: "a" }] },
        })
      ).status,
    ).toBe(404);
    const bare = makeHarness({ TOKEN_ENCRYPTION_KEY: undefined });
    const u = await bare.user();
    const s = (await bare.call("POST", "/api/sites", { key: u.key, json: {} })).data.site;
    const res = await bare.call("POST", `/api/sites/${s.id}/versions/0/presign`, {
      key: u.key,
      json: { files: [{ path: "a" }] },
    });
    expect(res.status).toBe(503);
    expect(res.data.error.code).toBe("not_configured");
  });
});

describe("manifest diff", () => {
  it("registers known blobs and reports the missing ones", async () => {
    const { h, owner, site, upload } = await setup();
    await upload(owner.key, [
      ["index.html", "<p>kept</p>"],
      ["a.css", "a{}"],
    ]);
    await h.call("POST", `/api/sites/${site.id}/versions?empty=true`, { key: owner.key });
    const known = await sha256Hex("<p>kept</p>");
    const fresh = await sha256Hex("brand new");
    const res = await h.call("POST", `/api/sites/${site.id}/versions/1/manifest`, {
      key: owner.key,
      json: {
        files: [
          { path: "home.html", sha256: known, size: 11 },
          { path: "new.js", sha256: fresh, size: 9 },
          { path: "wrong-size.html", sha256: known, size: 1 },
        ],
      },
    });
    expect(res.status).toBe(200);
    expect(res.data.registered).toEqual(["home.html"]);
    expect(res.data.missing.map((m: any) => m.path).sort()).toEqual(["new.js", "wrong-size.html"]);
    expect(res.data.version).toMatchObject({
      version: 1,
      fileCount: 1,
      totalSize: 11,
      defaultPage: "home.html",
    });
    const put = await h.call("PUT", `/api/sites/${site.id}/versions/1/files/new.js`, {
      key: owner.key,
      body: "brand new",
      headers: { "x-content-sha256": fresh },
    });
    expect(put.data.version.fileCount).toBe(2);
  });

  it("validates hashes and stays private to the owner", async () => {
    const { h, owner, other, site } = await setup();
    expect(
      (
        await h.call("POST", `/api/sites/${site.id}/versions/0/manifest`, {
          key: owner.key,
          json: { files: [{ path: "a", sha256: "XYZ", size: 1 }] },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await h.call("POST", `/api/sites/${site.id}/versions/0/manifest`, {
          key: other.key,
          json: { files: [] },
        })
      ).status,
    ).toBe(404);
  });

  it("never reuses blobs from another site", async () => {
    const { h, owner, other, upload } = await setup();
    await upload(owner.key, [["index.html", "secret page"]]);
    const theirs = (
      await h.call("POST", "/api/sites", { key: other.key, json: { subdomain: "their-site" } })
    ).data.site;
    const res = await h.call("POST", `/api/sites/${theirs.id}/versions/0/manifest`, {
      key: other.key,
      json: { files: [{ path: "x.html", sha256: await sha256Hex("secret page"), size: 11 }] },
    });
    expect(res.data.registered).toEqual([]);
    expect(res.data.missing).toHaveLength(1);
  });
});

describe("delete file and blob cleanup", () => {
  it("removes the file, fixes the totals and re-picks the default page", async () => {
    const { h, owner, site, upload } = await setup();
    await upload(owner.key, [
      ["index.html", "home"],
      ["about.html", "about!"],
    ]);
    const res = await h.call("DELETE", `/api/sites/${site.id}/versions/0/files`, {
      key: owner.key,
      json: { path: "index.html" },
    });
    expect(res.status).toBe(200);
    expect(res.data.version).toMatchObject({
      fileCount: 1,
      totalSize: 6,
      defaultPage: "about.html",
    });
    expect(
      (
        await h.call("DELETE", `/api/sites/${site.id}/versions/0/files`, {
          key: owner.key,
          json: { path: "index.html" },
        })
      ).status,
    ).toBe(404);
  });

  it("keeps bytes that another version still uses and drops unused ones", async () => {
    const { h, owner, site, upload } = await setup();
    const up = await upload(owner.key, [["index.html", "shared bytes"]]);
    const key = blobKey(site.id, up.data.files[0].hash);
    await h.call("POST", `/api/sites/${site.id}/versions`, { key: owner.key });
    await h.call("DELETE", `/api/sites/${site.id}/versions/1/files`, {
      key: owner.key,
      json: { path: "index.html" },
    });
    expect(await h.env.SITES.head(key)).toBeTruthy();
    await h.call("DELETE", `/api/sites/${site.id}/versions/0/files`, {
      key: owner.key,
      json: { path: "index.html" },
    });
    expect(await h.env.SITES.head(key)).toBeFalsy();
  });

  it("changes only the chosen version and keeps rows consistent after a copy", async () => {
    const {
      h,
      owner,
      site,
      upload,
      h: { db },
    } = await setup();
    await upload(owner.key, [
      ["index.html", "v0"],
      ["a.txt", "aaa"],
    ]);
    await h.call("POST", `/api/sites/${site.id}/versions`, { key: owner.key });
    await upload(owner.key, [["a.txt", "changed!"]], 1);
    const rows = async (n: number) => {
      const [v] = await db.select().from(versions).where(eq(versions.version, n));
      return db.select().from(files).where(eq(files.versionId, v!.id));
    };
    expect((await rows(0)).find((f) => f.path === "a.txt")!.size).toBe(3);
    expect((await rows(1)).find((f) => f.path === "a.txt")!.size).toBe(8);
    expect((await rows(1)).map((f) => f.path).sort()).toEqual(["a.txt", "index.html"]);
  });
});

describe("draft file transfers", () => {
  async function fixture() {
    const {
      h,
      owner: { key },
      other,
      site,
      upload,
    } = await setup();
    const url = `/api/sites/${site.id}`;
    const path = (n: number) => `${url}/versions/${n}/files`;
    const list = async (n: number) => (await h.call("GET", path(n), { key })).data;
    const transfer = (from: string, to: string, action = "move", n = 1, as = key) =>
      h.call("POST", `${path(n)}/transfer`, { key: as, json: { action, from, to } });
    const activate = (version: number, expectedActive: number) =>
      h.call("PUT", `${url}/active-version`, { key, json: { version, expectedActive } });
    await upload(key, [
      ["a_%/index.html", "home"],
      ["a_%/b/c.js", "abc"],
      ["aXX/x", "x"],
      ["file", "ok"],
    ]);
    await h.db.update(files).set({ createdAt: new Date(1000) });
    const clone = async () =>
      (await h.call("POST", `${url}/versions?baseVersion=0`, { key })).data.version;
    const draft = await clone();
    return { h, key, other, url, path, list, transfer, activate, upload, clone, draft };
  }

  it("keeps literal folder boundaries, default and content dates on moves, creates distinct duplicates", async () => {
    const { list, transfer, activate, clone } = await fixture();
    const original = await list(0);
    expect((await list(1)).files).toEqual(original.files);
    const moved = await transfer("a_%/", "📄/guide/");
    expect(moved.data).toMatchObject({
      version: { fileCount: 4, totalSize: 10, defaultPage: "📄/guide/index.html", active: false },
    });
    const copy = await transfer("📄/guide/index.html", "backup.html", "copy");
    expect(copy.data.version).toMatchObject({
      fileCount: 5,
      totalSize: 14,
      defaultPage: "📄/guide/index.html",
    });
    const rows = (await list(1)).files;
    expect(rows.map((f: any) => f.path)).toEqual([
      "aXX/x",
      "backup.html",
      "file",
      "📄/guide/b/c.js",
      "📄/guide/index.html",
    ]);
    const baseline = new Date(1000).toISOString();
    expect(rows[4]).toMatchObject({
      createdAt: baseline,
      modifiedAt: baseline,
      hash: await sha256Hex("home"),
    });
    expect(rows[1].hash).toBe(rows[4].hash);
    expect(rows[1].modifiedAt).toBe(rows[1].createdAt);
    expect(Date.parse(rows[1].createdAt)).toBeGreaterThan(1000);
    expect((await transfer("📄/guide/index.html", "start.html")).data.version.defaultPage).toBe(
      "start.html",
    );
    expect((await list(0)).files).toEqual(original.files);
    const stale = await clone();
    expect((await activate(1, 0)).status).toBe(200);
    expect((await transfer("file", "x", "move", stale.version)).status).toBe(409);
    expect((await activate(stale.version, 0)).status).toBe(409);
    expect((await activate(0, 1)).status).toBe(200);
    expect((await transfer("file", "x")).status).toBe(409);
    expect((await list(0)).files).toEqual(original.files);
  });

  it("keeps the implicit root index reachable when a legacy default is missing", async () => {
    const { h, draft, transfer } = await fixture();
    await transfer("a_%/index.html", "index.html");
    await h.db.update(versions).set({ defaultPage: null }).where(eq(versions.id, draft.id));
    expect((await transfer("index.html", "home/index.html")).data.version.defaultPage).toBe(
      "home/index.html",
    );
  });

  it("handles single, batch, manifest and identical writes without resetting creation", async () => {
    const { h, list, key, path, upload, url, activate } = await fixture();
    const row = async (n = 1) => (await list(n)).files.find((f: any) => f.path === "file");
    const initial = await row();
    expect((await h.call("PUT", `${path(1)}/file`, { key, body: "changed" })).status).toBe(200);
    const updated = await row();
    expect(updated.createdAt).toBe(initial.createdAt);
    expect(updated.modifiedAt > initial.modifiedAt).toBe(true);
    await upload(
      key,
      [
        ["file", "changed"],
        ["x", "new"],
      ],
      1,
    );
    expect(await row()).toMatchObject({
      hash: updated.hash,
      createdAt: updated.createdAt,
      modifiedAt: updated.modifiedAt,
    });
    await h.db
      .update(files)
      .set({ modifiedAt: new Date(2000) })
      .where(eq(files.path, "file"));
    await upload(
      key,
      [
        ["file", "batch"],
        ["x", "new"],
      ],
      1,
    );
    expect(Date.parse((await row()).modifiedAt)).toBeGreaterThan(2000);
    await h.db
      .update(files)
      .set({ modifiedAt: new Date(3000) })
      .where(eq(files.path, "file"));
    const diff = await h.call("POST", `${url}/versions/1/manifest`, {
      key,
      json: { files: [{ path: "file", sha256: await sha256Hex("abc"), size: 3 }] },
    });
    expect(diff.data.registered).toEqual(["file"]);
    const latest = await row();
    expect(latest.createdAt).toBe(initial.createdAt);
    expect(Date.parse(latest.modifiedAt)).toBeGreaterThan(3000);
    await activate(1, 0);
    await h.call("POST", `${url}/versions?baseVersion=1`, { key });
    expect(await row(2)).toEqual(latest);
  });

  it("rejects unauthorized, live, empty, invalid and conflicting transfers without partial writes", async () => {
    const { transfer, list, other, h, key, url } = await fixture();
    const before = await list(1);
    expect((await transfer("file", "x", "copy", 1, "")).status).toBe(401);
    expect((await transfer("file", "x", "copy", 1, other.key)).status).toBe(404);
    expect((await transfer("file", "x", "move", 0)).status).toBe(409);
    await h.call("POST", `${url}/versions?empty=true`, { key });
    expect((await transfer("file", "x", "copy", 2)).status).toBe(409);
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
        expect((await transfer(from, to, action)).status, `${from} to ${to}`).toBe(status);
      }
    }
    expect(await list(1)).toEqual(before);
  });

  it("rechecks an occupied destination under the transaction lock", async () => {
    const { h, transfer, draft, list } = await fixture();
    const original = database.transaction;
    vi.spyOn(database, "transaction").mockImplementationOnce(async (pool, work) => {
      await h.db.insert(files).values({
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
    const { h, transfer, draft } = await fixture();
    await h.db
      .execute(sql`with recursive n(i) as (select 1 union all select i+1 from n where i < ${MAX_FILES_PER_VERSION - 4})
      insert into files (id, version_id, path, hash, size, content_type, created_at)
      select 'fl_' || i, ${draft.id}, 'folder/file' || i, 'test', 1, 'text/plain', 0 from n`);
    expect((await transfer("file", "copy", "copy")).status).toBe(413);
    expect((await transfer("folder/", "renamed/")).data.version.fileCount).toBe(
      MAX_FILES_PER_VERSION,
    );
  });
});
