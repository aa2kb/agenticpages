import { expect, it } from "vitest";

import { signToken } from "../../../lib/helpers/hash";
import { createFilesFixture } from "../../support/files-fixture";
import type { TestResponse, Harness } from "../../support/harness";
import { makeHarness } from "../../support/harness";
import type { Fields } from "../../support/read-response";
import { required } from "../../support/required";

async function presigned(
  path = "index.html",
): Promise<Awaited<ReturnType<typeof createFilesFixture>> & { res: TestResponse }> {
  const session = await createFilesFixture();
  const res = await session.h.post(`/api/sites/${session.site.id}/versions/0/presign`, {
    key: session.owner.key,
    json: { files: [{ path }, { path: "dir/b.txt" }] },
  });
  return { ...session, res };
}
const local = (url: string): string => url.replace("https://app.agenticpages.test", "");
async function verifyInvalidTokens(harness: Harness, site: Fields["site"]): Promise<void> {
  const expired = await signToken(harness.env.TOKEN_ENCRYPTION_KEY!, {
    s: site.id,
    v: 0,
    p: "index.html",
    exp: Date.now() - 1000,
  });
  expect(
    (
      await harness.put(`/api/sites/${site.id}/versions/0/files/index.html?token=${expired}`, {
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
      await harness.put(`/api/sites/${site.id}/versions/0/files/index.html?token=${forged}`, {
        body: "x",
      })
    ).status,
  ).toBe(401);
}
it("hands out signed PUT URLs that work without any other credentials", async () => {
  const { h: harness, res, site } = await presigned();
  expect(res.status).toBe(200);
  expect(res.field("urls")).toHaveLength(2);
  const first = required(res.field("urls")[0]);
  expect(first).toMatchObject({ path: "index.html", method: "PUT" });
  expect(first.url).toContain(`/api/sites/${site.id}/versions/0/files/index.html?token=`);
  const put = await harness.put(local(first.url), { body: "<p>signed</p>" });
  expect(put.status).toBe(200);
  expect(put.field("file").path).toBe("index.html");
  const nested = await harness.put(local(required(res.field("urls")[1]).url), {
    body: "nested",
  });
  expect(nested.field("file").path).toBe("dir/b.txt");
});

it("rejects a token used for another path, version, site or after it expired", async () => {
  const { h: harness, res, site, other } = await presigned();
  const token = new URL(required(res.field("urls")[0]).url).searchParams.get("token")!;
  expect(
    (
      await harness.put(`/api/sites/${site.id}/versions/0/files/other.html?token=${token}`, {
        body: "x",
      })
    ).status,
  ).toBe(401);
  await harness.post(`/api/sites/${site.id}/versions`, {
    key: (await harness.user("owner@example.com")).key,
  });
  expect(
    (
      await harness.put(`/api/sites/${site.id}/versions/1/files/index.html?token=${token}`, {
        body: "x",
      })
    ).status,
  ).toBe(401);
  expect(
    (
      await harness.put(
        `/api/sites/st_other0000000000/versions/0/files/index.html?token=${token}`,
        {
          body: "x",
        },
      )
    ).status,
  ).toBe(401);
  expect(
    (
      await harness.put(`/api/sites/${site.id}/versions/0/files/index.html?token=garbage`, {
        body: "x",
      })
    ).status,
  ).toBe(401);
  await verifyInvalidTokens(harness, site);
  expect(other.user.id).toBeDefined();
});

it("stops a token once the site is deleted", async () => {
  const { h: harness, res, owner, site } = await presigned();
  await harness.delete(`/api/sites/${site.id}`, { key: owner.key });
  expect((await harness.put(local(required(res.field("urls")[0]).url), { body: "x" })).status).toBe(
    404,
  );
});

it("limits the request to 100 files, needs access and a configured key", async () => {
  const { h: harness, owner, other, site } = await createFilesFixture();
  const paths = Array.from({ length: 101 }, (_, i) => ({ path: `f${i}.txt` }));
  expect(
    (
      await harness.post(`/api/sites/${site.id}/versions/0/presign`, {
        key: owner.key,
        json: { files: paths },
      })
    ).status,
  ).toBe(400);
  expect(
    (
      await harness.post(`/api/sites/${site.id}/versions/0/presign`, {
        key: other.key,
        json: { files: [{ path: "a" }] },
      })
    ).status,
  ).toBe(404);
  const bare = makeHarness({ TOKEN_ENCRYPTION_KEY: undefined });
  const account = await bare.user();
  const unconfiguredSite = (
    await bare.call("POST", "/api/sites", { key: account.key, json: {} })
  ).field("site");
  const res = await bare.call("POST", `/api/sites/${unconfiguredSite.id}/versions/0/presign`, {
    key: account.key,
    json: { files: [{ path: "a" }] },
  });
  expect(res.status).toBe(503);
  expect(res.field("error").code).toBe("not_configured");
});
