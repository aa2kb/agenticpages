import { expect, it } from "vitest";

import type { TestResponse, TestUser, Harness } from "../../support/harness";
import type { Fields } from "../../support/read-response";
import { required } from "../../support/required";
import { team } from "../../support/team-fixture";

const png =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
type VerifyBrandingOptions = {
  harness: Harness;
  owner: TestUser;
  mia: TestUser;
  first: Fields["site"];
  second: Fields["site"];
  readResource: (label: string, key?: string) => Promise<TestResponse>;
};
async function verifyBranding({
  harness,
  owner,
  mia,
  first,
  second,
  readResource,
}: VerifyBrandingOptions): Promise<void> {
  expect((await readResource(second.subdomain)).field("header")).toMatchObject({
    enabled: true,
    logo: png,
    background: "#123456",
    text: "#ffffff",
    accent: "#88AAFF",
  });
  const site = `/api/sites/${first.id}`;
  expect((await harness.get(site, { key: owner.key })).field("site")).toMatchObject({
    role: "view",
    headerEnabled: true,
  });
  expect(
    (await harness.patch(site, { key: owner.key, json: { headerEnabled: false } })).status,
  ).toBe(403);
  expect(
    (await harness.get(`${site}/versions/0/files/preview?path=index.html`, { key: owner.key }))
      .status,
  ).toBe(403);
  expect(
    (await harness.patch(site, { key: mia.key, json: { headerEnabled: false } })).field("site"),
  ).toMatchObject({ role: "manage", headerEnabled: false });
  expect((await readResource(first.subdomain, mia.key)).data).toMatchObject({
    access: "allow",
    header: { enabled: false, accent: "#88AAFF" },
  });
  expect((await readResource(first.subdomain)).data).toMatchObject({
    access: "sign_in",
    page: null,
    frameUrl: null,
  });
  expect((await readResource(second.subdomain)).field("header").enabled).toBe(true);
}
it("applies branding across a workspace and toggles only the selected page, keeping its access", async () => {
  const { h: harness, ws, owner, mia, lee, page } = await team();
  const path = `/api/workspaces/${ws.id}`;
  const first = await page(mia.key, { accessLevel: "private" });
  const second = await page(owner.key, { accessLevel: "public" });
  const branding = {
    headerLogo: png,
    headerBackground: "#123456",
    headerText: "#ffffff",
    headerAccent: "#88AAFF",
  };
  const patchSettings = (key: string, json: object): Promise<TestResponse> =>
    harness.patch(path, { key, json });
  expect((await patchSettings(mia.key, branding)).status).toBe(403);
  const member = required(
    (await harness.get(`${path}/members`, { key: owner.key }))
      .field("members")
      .find((m) => m.email === lee.user.email),
  );
  expect(
    (
      await harness.patch(`${path}/members/${member.id}`, {
        key: owner.key,
        json: { role: "admin" },
      })
    ).status,
  ).toBe(200);
  expect((await patchSettings(lee.key, branding)).field("workspace").settings).toMatchObject(
    branding,
  );
  const readResource = (label: string, key?: string): Promise<TestResponse> =>
    harness.get(`/api/view/${label}?track=false`, { key });
  await verifyBranding({ harness, owner, mia, first, second, readResource });

  expect(
    (
      await patchSettings(owner.key, {
        headerLogo: null,
        headerBackground: null,
        headerText: null,
        headerAccent: null,
      })
    ).status,
  ).toBe(200);
  expect((await readResource(second.subdomain)).field("header")).toMatchObject({
    logo: null,
    background: null,
    text: null,
    accent: null,
  });
});

it("rejects executable or remote logos, oversized bytes, mismatched image formats and arbitrary CSS", async () => {
  const { h: harness, ws, owner } = await team();
  const updateSettings = (json: object): Promise<TestResponse> =>
    harness.patch(`/api/workspaces/${ws.id}`, { key: owner.key, json });
  for (const headerLogo of [
    "https://example.org/a.png",
    "data:image/svg+xml;base64,PHN2Zy8+",
    png.replace("png", "jpeg"),
    "data:image/webp;base64,broken",
    `data:image/png;base64,${btoa("x".repeat(65_537))}`,
    "data:image/png;base64,AAAA==",
  ]) {
    expect((await updateSettings({ headerLogo })).status).toBe(400);
  }
  for (const headerText of ["#fff", "blue", "#01234567", "url(//example.org)", "#FFFFFG"]) {
    expect((await updateSettings({ headerText })).status).toBe(400);
  }
  expect((await updateSettings({ headerLogo: png })).status).toBe(200);
});
