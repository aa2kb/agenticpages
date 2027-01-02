import { expect, it } from "vitest";

import { makeHarness } from "../../support/harness";
import { required } from "../../support/required";
import { team } from "../../support/team-fixture";

it("gives everyone a personal workspace on sign-in", async () => {
  const harness = makeHarness();
  const account = await harness.user("solo@example.com");
  const res = await harness.get("/api/workspaces", { key: account.key });
  expect(res.status).toBe(200);
  expect(res.field("workspaces")).toHaveLength(1);
  expect(res.field("workspaces")[0]).toMatchObject({
    personal: true,
    role: "owner",
    current: true,
  });
});

it("turns invitations into members when they sign in", async () => {
  const { h: harness, ws, owner, mia } = await team();
  const list = await harness.get(`/api/workspaces/${ws.id}/members`, { key: owner.key });
  expect(list.status).toBe(200);
  const byEmail = Object.fromEntries(list.field("members").map((m) => [m.email, m]));
  expect(byEmail["owner@acme.com"]).toMatchObject({ role: "owner", status: "active" });
  expect(byEmail["mia@acme.com"]).toMatchObject({
    role: "member",
    status: "active",
    userId: mia.user.id,
  });
  const mine = await harness.get("/api/workspaces", { key: mia.key });
  expect(mine.field("workspaces").map((w) => w.id)).toContain(ws.id);
});

it("keeps settings, members admin and activity for owners and admins", async () => {
  const { h: harness, ws, owner, mia, outsider } = await team();
  expect(
    (await harness.patch(`/api/workspaces/${ws.id}`, { key: mia.key, json: { name: "Nope" } }))
      .status,
  ).toBe(403);
  expect((await harness.get(`/api/workspaces/${ws.id}/activity`, { key: mia.key })).status).toBe(
    403,
  );
  expect((await harness.get(`/api/workspaces/${ws.id}/visitors`, { key: mia.key })).status).toBe(
    403,
  );
  expect((await harness.get(`/api/workspaces/${ws.id}/analytics`, { key: mia.key })).status).toBe(
    403,
  );
  expect((await harness.get(`/api/workspaces/${ws.id}`, { key: outsider.key })).status).toBe(404);

  const upd = await harness.patch(`/api/workspaces/${ws.id}`, {
    key: owner.key,
    json: { headerLabel: "Acme internal", commentVisibility: "own" },
  });
  expect(upd.status).toBe(200);
  expect(upd.field("workspace").settings).toMatchObject({
    headerLabel: "Acme internal",
    commentVisibility: "own",
  });

  const members = (await harness.get(`/api/workspaces/${ws.id}/members`, { key: owner.key })).field(
    "members",
  );
  const miaRow = required(members.find((m) => m.email === "mia@acme.com"));
  expect(
    (
      await harness.patch(`/api/workspaces/${ws.id}/members/${miaRow.id}`, {
        key: owner.key,
        json: { role: "admin" },
      })
    ).status,
  ).toBe(200);
  expect((await harness.get(`/api/workspaces/${ws.id}/activity`, { key: mia.key })).status).toBe(
    200,
  );

  const act = await harness.get(`/api/workspaces/${ws.id}/activity`, { key: owner.key });
  expect(act.field("activity").length).toBeGreaterThan(0);
});

it("shows the member list to owners and admins only", async () => {
  const { h: harness, ws, owner, mia, lee, outsider } = await team();
  const path = `/api/workspaces/${ws.id}/members`;
  const all = await harness.get(path, { key: owner.key });
  const row = required(all.field("members").find(({ userId }) => userId === mia.user.id));
  const json = { role: "admin" };
  expect((await harness.patch(`${path}/${row.id}`, { key: owner.key, json })).status).toBe(200);
  for (const reader of [owner, mia]) {
    expect((await harness.get(path, { key: reader.key })).field("members")).toHaveLength(3);
  }
  const refused = await harness.get(path, { key: lee.key });
  expect(refused.status).toBe(403);
  expect(JSON.stringify(refused.data)).not.toContain("mia@acme.com");
  expect((await harness.get(path, { key: outsider.key })).status).toBe(404);
});

it("lets members leave but not the owner", async () => {
  const { h: harness, ws, owner, lee } = await team();
  expect(
    (await harness.post(`/api/workspaces/${ws.id}/leave`, { key: owner.key })).status,
  ).toBeGreaterThanOrEqual(400);
  expect((await harness.post(`/api/workspaces/${ws.id}/leave`, { key: lee.key })).status).toBe(200);
  expect((await harness.get(`/api/workspaces/${ws.id}`, { key: lee.key })).status).toBe(404);
});
