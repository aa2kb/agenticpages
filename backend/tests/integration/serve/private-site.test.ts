import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { sites } from "../../../db/schema";
import { lastCode, cookieOf, signIn } from "../../support/gate-session";
import { postAction } from "../../support/post-gate";
import { fetchHost, makeServeHarness, seedSite } from "../../support/testkit";

const HOST = "acme.agenticpages.test";

it("lets listed emails and the owner in; sends no mail to anyone else, with the same reply", async () => {
  const harness = makeServeHarness();
  await seedSite(harness, {
    access: "private",
    shares: ["Friend@Example.com"],
    ownerEmail: "owner@example.com",
  });
  const stranger = await postAction(
    harness,
    { action: "send-code" },
    { email: "stranger@example.com" },
  );
  const friend = await postAction(
    harness,
    { action: "send-code" },
    { email: "friend@example.com" },
  );
  expect(stranger.status).toBe(200);
  expect(stranger.text).toBe(friend.text);
  expect(harness.sent.map((m) => m.to)).toEqual(["friend@example.com"]);
  const ok = await postAction(
    harness,
    { action: "verify-code" },
    {
      email: "friend@example.com",
      code: lastCode(harness),
    },
  );
  expect(
    (await fetchHost(harness, HOST, { path: "/", headers: { cookie: cookieOf(ok) } })).text,
  ).toContain("hello");
  const owner = await signIn(harness, "owner@example.com");
  expect(owner.status).toBe(200);
});

it("refuses a stranger's code and shows 403 to a viewer removed from the list", async () => {
  const harness = makeServeHarness();
  await seedSite(harness, { access: "private", shares: ["friend@example.com"] });
  expect(
    (
      await postAction(
        harness,
        { action: "verify-code" },
        { email: "stranger@example.com", code: "123456" },
      )
    ).status,
  ).toBe(400);

  const cookie = cookieOf(await signIn(harness, "friend@example.com"));
  expect((await fetchHost(harness, HOST, { path: "/", headers: { cookie } })).status).toBe(200);
  const { siteShares } = await import("../../../db/schema");
  await harness.db.delete(siteShares);
  const gone = await fetchHost(harness, HOST, {
    path: "/",
    headers: { cookie, accept: "text/html" },
  });
  expect(gone.status).toBe(403);
  expect(gone.text).not.toContain("hello");
});

it("never lets a gated-only code open a private site for an unlisted email", async () => {
  const harness = makeServeHarness();
  const { site } = await seedSite(harness, { access: "gated" });
  await postAction(harness, { action: "send-code" }, { email: "x@example.com" });
  const code = lastCode(harness);
  await harness.db.update(sites).set({ accessLevel: "private" }).where(eq(sites.id, site.id));
  expect(
    (await postAction(harness, { action: "verify-code" }, { email: "x@example.com", code })).status,
  ).toBe(400);
});
