import { expect, it } from "vitest";

import { createSitesFixture } from "../../support/sites-fixture";

it("creates numbered versions that copy the previous files, or start empty", async () => {
  const { h: harness, owner, create } = await createSitesFixture();
  const site = await create(owner.key);
  const form = new FormData();
  form.append("files", new File(["<h1>hi</h1>"], "index.html", { type: "text/html" }));
  form.append("files", new File(["body{}"], "css/a.css"));
  expect(
    (
      await harness.post(`/api/sites/${site.id}/versions/0/upload`, {
        key: owner.key,
        body: form,
      })
    ).status,
  ).toBe(200);
  const v1 = await harness.post(`/api/sites/${site.id}/versions`, { key: owner.key });
  expect(v1.status).toBe(201);
  expect(v1.field("version")).toMatchObject({
    version: 1,
    fileCount: 2,
    defaultPage: "index.html",
    active: false,
  });
  const v2 = await harness.post(`/api/sites/${site.id}/versions?empty=true`, {
    key: owner.key,
  });
  expect(v2.field("version")).toMatchObject({
    version: 2,
    fileCount: 0,
    defaultPage: null,
    totalSize: 0,
  });
  const list = await harness.get(`/api/sites/${site.id}/versions`, { key: owner.key });
  expect(list.field("versions").map((v) => v.version)).toEqual([2, 1, 0]);
  expect(list.field("versions").find((v) => v.active)?.version).toBe(0);
  expect(list.field("activeVersion")).toBe(0);
});

it("activates a version and rolls back by activating an older one", async () => {
  const { h: harness, owner, create } = await createSitesFixture();
  const site = await create(owner.key);
  await harness.post(`/api/sites/${site.id}/versions`, { key: owner.key });
  const up = await harness.put(`/api/sites/${site.id}/active-version`, {
    key: owner.key,
    json: { version: 1 },
  });
  expect(up.data).toMatchObject({ activeVersion: 1, version: { version: 1, active: true } });
  expect(
    (await harness.get(`/api/sites/${site.id}`, { key: owner.key })).field("site").currentVersion
      ?.version,
  ).toBe(1);
  expect(
    (
      await harness.put(`/api/sites/${site.id}/active-version`, {
        key: owner.key,
        json: { version: 0 },
      })
    ).field("activeVersion"),
  ).toBe(0);
  expect(
    (
      await harness.put(`/api/sites/${site.id}/active-version`, {
        key: owner.key,
        json: { version: 9 },
      })
    ).status,
  ).toBe(404);
});

it("sets the default page to an existing file only", async () => {
  const { h: harness, owner, create } = await createSitesFixture();
  const site = await create(owner.key);
  const form = new FormData();
  form.append("files", new File(["a"], "index.html"));
  form.append("files", new File(["b"], "about.html"));
  await harness.post(`/api/sites/${site.id}/versions/0/upload`, { key: owner.key, body: form });
  const ok = await harness.put(`/api/sites/${site.id}/versions/0/default-page`, {
    key: owner.key,
    json: { defaultPage: "about.html" },
  });
  expect(ok.field("version").defaultPage).toBe("about.html");
  expect(
    (
      await harness.put(`/api/sites/${site.id}/versions/0/default-page`, {
        key: owner.key,
        json: { defaultPage: "nope.html" },
      })
    ).status,
  ).toBe(404);
  expect(
    (
      await harness.put(`/api/sites/${site.id}/versions/7/default-page`, {
        key: owner.key,
        json: { defaultPage: "index.html" },
      })
    ).status,
  ).toBe(404);
});
