import { expect, it } from "vitest";

import type { User } from "../../../db/schema";
import type { TestResponse, TestUser, Harness } from "../../support/harness";
import type { Fields } from "../../support/read-response";
import { required } from "../../support/required";
import { team } from "../../support/team-fixture";

type CheckDriveListingOptions = {
  getResource: (key: string, path: string) => Promise<TestResponse>;
  key: string;
  base: string;
  user: User;
  mia: TestUser;
  drive: Fields["drives"][number];
};
async function checkDriveListing({
  getResource,
  key,
  base,
  user,
  mia,
  drive,
}: CheckDriveListingOptions): Promise<void> {
  const list = (await getResource(key, `${base}/drives`)).body("drives");
  expect(list.page.total).toBe(3);
  expect(list.drives.filter((d) => d.primary)).toEqual([list.drives[0]]);
  expect(list.drives[0]).toMatchObject({
    name: "Personal Drive",
    owner: { id: user.id },
    role: "manage",
  });
  const personalName: unknown = expect.stringContaining(mia.user.email);
  const personalOwner: unknown = expect.objectContaining({ id: mia.user.id });
  expect(list.drives).toContainEqual(
    expect.objectContaining({
      id: drive.id,
      role: "view",
      name: personalName,
      owner: personalOwner,
      personal: true,
      primary: false,
      can: drive.can,
    }),
  );
}
type CheckDirectoryOptions = {
  getResource: (key: string, path: string) => Promise<TestResponse>;
  key: string;
  base: string;
  drive: Fields["drives"][number];
  child: Fields["folder"];
  rootPage: Fields["site"];
  nested: Fields["site"];
};
async function checkDirectory({
  getResource,
  key,
  base,
  drive,
  child,
  rootPage,
  nested,
}: CheckDirectoryOptions): Promise<void> {
  const root = (await getResource(key, `${base}/pages?folder=${drive.id}`)).body("directory");
  expect(root.folders).toMatchObject([{ id: child.id, role: "view" }]);
  expect(root.pages).toMatchObject([{ id: rootPage.id, role: "view" }]);
  expect((await getResource(key, `${base}/pages?folder=${child.id}`)).field("pages")).toMatchObject(
    [{ id: nested.id, folderName: "Drafts", folderId: child.id, role: "view" }],
  );
  expect(
    (await getResource(key, `${base}/pages/rows?folder=${child.id}`)).field("pages"),
  ).toMatchObject([{ id: nested.id, role: "view", folderId: child.id }]);
  expect(
    (await getResource(key, `${base}/pages/rows?view=sites&limit=1&page=2`)).field("page"),
  ).toMatchObject({ total: 2, pages: 2 });
  for (const suffix of ["/pages", "/pages/rows", "/pages?view=shared-with-me"]) {
    expect((await getResource(key, base + suffix)).field("pages")).toEqual([]);
  }
}
type CheckPageRightsOptions = {
  harness: Harness;
  getResource: (key: string, path: string) => Promise<TestResponse>;
  key: string;
  user: User;
  site: string;
  viewer: string;
  child: Fields["folder"];
  elsewhere: Fields["drives"][number];
  base: string;
  otherSite: Fields["site"];
};
async function checkPageRights({
  harness,
  getResource,
  key,
  user,
  site,
  viewer,
  child,
  elsewhere,
  base,
  otherSite,
}: CheckPageRightsOptions): Promise<void> {
  expect((await getResource(key, site)).field("site").folderId).toBe(child.id);
  expect((await getResource(key, viewer)).data).toMatchObject({
    access: "allow",
    role: "view",
    comments: { canComment: false, canSeeInternal: false },
  });
  expect((await getResource(key, `/api/folders/${elsewhere.id}`)).status).toBe(404);
  expect((await getResource(key, `${base}/pages/rows?folder=${elsewhere.id}`)).status).toBe(404);
  expect((await getResource(key, `/api/sites/${otherSite.id}`)).status).toBe(404);
  expect((await harness.patch(site, { key, json: { name: "Edited" } })).status).toBe(403);
  expect((await harness.patch(site, { key, json: { folderId: null } })).status).toBe(403);
  expect(
    (await harness.patch(`${site}/access`, { key, json: { accessLevel: "public" } })).status,
  ).toBe(403);
  expect((await harness.post(`${site}/comments`, { key, json: { body: "No" } })).status).toBe(403);
  expect(
    (
      await harness.post(`${site}/shares`, {
        key,
        json: { email: user.email, notify: false },
      })
    ).status,
  ).toBe(403);
  expect((await harness.post(`${site}/archive`, { key })).status).toBe(403);
  expect((await harness.delete(site, { key })).status).toBe(403);
}
async function checkDrivePage(
  harness: Harness,
  mia: TestUser,
  getResource: CheckPageRightsOptions["getResource"],
): Promise<Pick<CheckPageRightsOptions, "elsewhere" | "otherSite">> {
  const solo = required(
    (await getResource(mia.key, "/api/workspaces")).field("workspaces").find((w) => w.personal),
  );
  const elsewhere = required(
    (await getResource(mia.key, `/api/workspaces/${solo.id}/drives`)).field("drives")[0],
  );
  const otherSite = (
    await harness.post("/api/sites", { key: mia.key, json: { workspaceId: solo.id } })
  ).field("site");
  return { elsewhere, otherSite };
}
it("gives owners and active admins read access to private pages only in their workspace", async () => {
  const { h: harness, ws, owner, mia, lee, page } = await team();
  const base = `/api/workspaces/${ws.id}`;
  const getResource = (key: string, path: string): Promise<TestResponse> =>
    harness.get(path, { key });
  const members = (await getResource(owner.key, `${base}/members`)).field("members");
  const path = `${base}/members/${required(members.find((m) => m.userId === lee.user.id)).id}`;
  const setRole = (role: string): Promise<TestResponse> =>
    harness.patch(path, { key: owner.key, json: { role } });
  const drive = required((await getResource(mia.key, `${base}/drives`)).field("drives")[0]);
  const child = (
    await harness.post(`${base}/folders`, {
      key: mia.key,
      json: { parentId: drive.id, name: "Drafts" },
    })
  ).field("folder");
  const rootPage = await page(mia.key);
  const nested = await page(mia.key, { folderId: child.id });
  const site = `/api/sites/${nested.id}`;
  const viewer = `/api/view/${nested.subdomain}?track=false`;
  const outside = await checkDrivePage(harness, mia, getResource);
  expect((await getResource(lee.key, site)).status).toBe(404);
  expect((await setRole("admin")).status).toBe(200);
  const scope = { ...outside, harness, getResource, base, child, site, viewer };
  for (const { key, user } of [owner, lee]) {
    await checkDriveListing({ getResource, key, base, user, mia, drive });

    await checkDirectory({ getResource, key, base, drive, child, rootPage, nested });

    await checkPageRights({ ...scope, key, user });
  }
  expect((await setRole("member")).status).toBe(200);
  expect((await getResource(lee.key, `${base}/drives`)).field("drives")).toHaveLength(1);
  expect((await getResource(lee.key, site)).status).toBe(404);
  expect((await getResource(lee.key, viewer)).field("access")).toBe("forbidden");
  expect((await getResource(lee.key, `${base}/pages/rows?folder=${child.id}`)).status).toBe(404);
  expect((await setRole("admin")).status).toBe(200);
  expect((await harness.delete(path, { key: owner.key })).status).toBe(200);
  expect((await getResource(lee.key, `${base}/drives`)).status).toBe(404);
  expect((await getResource(lee.key, site)).status).toBe(404);
  expect((await harness.post(`${site}/archive`, { key: mia.key })).status).toBe(200);
  expect(
    (await getResource(owner.key, `${base}/pages/rows?view=archive`)).field("page").total,
  ).toBe(0);
  expect((await getResource(owner.key, site)).status).toBe(404);
});
