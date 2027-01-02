import { expect, it } from "vitest";

import type { TestResponse } from "../../support/harness";
import { viewerProofIn } from "../../support/harness";
import { invitationToken, mailedCode, redeemWithCode } from "../../support/invitation-mail";
import { createInvitationsFixture } from "../../support/invitations-fixture";
import { sortedCopy } from "../../support/sorted-copy";
import type { Fetched } from "../../support/testkit";
import { fetchHost, makeServeHarness, seedSite } from "../../support/testkit";

const path = "/api/reader/invite";
const app = { origin: "https://app.agenticpages.test", "x-ap-csrf": "1" };
const email = "guest@example.org";
it("lets only one simultaneous exchange succeed and never switches another signed-in guest", async () => {
  const { send, open, h: harness, secret } = await createInvitationsFixture();
  await send();
  const token = secret();
  await harness.post(`${path}/code`, { headers: app, json: { token } });
  const code = mailedCode(harness.sent, email);
  const redeem = (): Promise<TestResponse> =>
    harness.post(path, { headers: app, json: { token, code } });
  const results = await Promise.all([redeem(), redeem()]);
  expect(sortedCopy(results.map((r) => r.status))).toEqual([200, 400]);
  const cookie = results
    .find((r) => r.status === 200)!
    .headers.get("set-cookie")!
    .split(";")[0]!;
  await send(["someone@example.org"]);
  expect(
    (await harness.post(path, { headers: { ...app, cookie }, json: { token: secret() } })).status,
  ).toBe(409);
  expect((await open()).status).toBe(200);
});

it("does not grant owner or team powers when the page link goes to a manager", async () => {
  const { site, send, enter, h: harness, base } = await createInvitationsFixture();
  await send(["owner@company.test"]);
  const headers = await enter();
  const view = await harness.get(`/api/view/${site.subdomain}`, { headers });
  expect(view.field("comments").canSeeInternal).toBe(false);
  expect(
    (await harness.patch(`${base}/access`, { headers, json: { accessLevel: "public" } })).status,
  ).toBe(401);
  expect(
    (
      await harness.post(`${base}/comments`, {
        headers,
        json: { internal: true, body: "Team" },
      })
    ).status,
  ).toBe(403);
});

it.each([true, false])(
  "invalidates embedded content at logout (source host enabled %s)",
  async (source) => {
    const harness = makeServeHarness({ SOURCE_SITES: source ? "acme" : "" });
    const { site, owner } = await seedSite(harness, {
      access: "gated",
      files: { "index.html": "Sample content" },
    });
    const { key } = await harness.user(owner.email);
    await harness.post(`/api/sites/${site.id}/shares/send`, {
      key,
      json: { emails: [email] },
    });
    const session = await redeemWithCode(harness, invitationToken(harness.sent), app);
    const headers = { ...app, cookie: session.headers.get("set-cookie")!.split(";")[0]! };
    const shell = await fetchHost(harness, "acme.agenticpages.test", {
      path: "/",
      headers: { "sec-fetch-dest": "document", "sec-fetch-mode": "navigate" },
    });
    const proof = source ? viewerProofIn(shell.text) : "";
    const view = await harness.get("/api/view/acme", {
      headers: { ...headers, "X-AP-Viewer-Proof": proof },
    });
    const frame = {
      "sec-fetch-dest": "iframe",
      "sec-fetch-mode": "navigate",
      referer: `${app.origin}/`,
    };
    const url = new URL(view.field("frameUrl"));
    const init = await fetchHost(harness, url.hostname, {
      path: url.pathname + url.search,
      headers: frame,
    });
    const cookie = init.headers.get("set-cookie")!.split(";")[0]!;
    const readResource = (): Promise<Fetched> =>
      fetchHost(harness, url.hostname, { path: "/index.html", headers: { ...frame, cookie } });
    expect((await readResource()).text).toContain("Sample content");
    await harness.post("/api/reader/logout", { headers });
    expect((await readResource()).text).not.toContain("Sample content");
  },
);
