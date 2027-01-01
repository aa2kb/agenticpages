import { it, expect } from "vitest";

import { createMeasurementFixture } from "../../support/measurement-fixture";

async function signInViewer(
  { h: harness, invite, send, report }: Awaited<ReturnType<typeof createMeasurementFixture>>,
  email: string,
): Promise<string> {
  expect((await invite(email)).status).toBe(201);
  expect((await send({ email }, "", { path: "gate/send-code" })).status).toBe(200);
  const code = /\b(\d{6})\b/.exec(harness.sent.at(-1)!.subject)![1]!;
  const signed = await send({ email, code }, "", { path: "gate/verify-code" });
  const cookie = signed.headers.get("set-cookie")!.split(";")[0]!;
  expect((await report("group=auth")).field("items")[0]).toMatchObject({
    attempts: 1,
    successes: 1,
    withoutView: 1,
  });
  return cookie;
}
it("separates fresh sign-ins, verified views and reusing a session", async () => {
  const setup = await createMeasurementFixture("gated");
  const { report, enable, send, view, click, timeline } = setup;
  await enable({ enabled: true });
  const email = "client@example.com";
  const cookie = await signInViewer(setup, email);
  expect((await send(view, cookie)).status).toBe(204);
  await send({ ...view, view: crypto.randomUUID() }, cookie);
  expect((await report("group=visitor&days=90")).data).toMatchObject({
    days: 30,
    items: [
      { key: email, attempts: 1, successes: 1, signInRate: 100, verifiedViews: 2, withoutView: 0 },
    ],
  });
  expect((await send(click, cookie)).status).toBe(204);
  const activity = await timeline(email);
  expect(activity.status).toBe(200);
  expect(activity.body("events").items.map((e) => e.type)).toEqual([
    "click",
    "view",
    "view",
    "sign_in",
    "invited",
  ]);
  for (const group of [
    "day",
    "hour",
    "device",
    "browserId",
    "session",
    "platform",
    "language",
    "browser",
    "version",
    "target",
    "source",
    "viewport",
    "region",
    "country",
  ]) {
    expect((await report(`group=${group}`)).status, group).toBe(200);
  }
});
