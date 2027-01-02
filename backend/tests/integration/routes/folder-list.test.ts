/** GET /workspaces/{ws}/folders and the trail in GET /folders/{id}. */
import { expect, it } from "vitest";

import { names, sharingTeam } from "../../support/sharing-fixture";

it("gives the top level, one folder's children, a search and the starred folders", async () => {
  const { h: harness, base, mia, drive, nested } = await sharingTeam();
  const { key } = mia;
  const listFolders = async (query: string): Promise<string[]> =>
    names((await harness.get(`${base}/folders?sort=name&${query}`, { key })).field("folders"));
  expect(await listFolders("")).toEqual(["Alone", "Drive", "Lee drive", "Personal Drive"]);
  expect(await listFolders(`parent=${drive.id}`)).toEqual(["Nested"]);
  expect(await listFolders("q=NEST")).toEqual(["Nested"]);
  expect(await listFolders("q=100%25")).toEqual([]);
  expect(await listFolders(`parent=${drive.id}&q=alone`)).toEqual([]);
  const star = await harness.put("/api/stars", { key, json: { type: "folder", id: nested.id } });
  expect(star.status).toBe(200);
  expect(await listFolders("view=starred")).toEqual(["Nested"]);
  expect(await listFolders("view=starred&q=drive")).toEqual([]);
});

it("pages the folders with an exact total", async () => {
  const { h: harness, base, mia } = await sharingTeam();
  const { key } = mia;
  const second = await harness.get(`${base}/folders?sort=name&limit=3&page=2`, { key });
  expect(names(second.field("folders"))).toEqual(["Personal Drive"]);
  expect(second.field("page")).toEqual({ total: 4, page: 2, pages: 2, limit: 3 });
  expect((await harness.get(`${base}/folders?limit=101`, { key })).status).toBe(400);
  expect((await harness.get(`${base}/folders?view=archive`, { key })).status).toBe(400);
});

it("shows each person the folders they can open in the directory, and hides the rest", async () => {
  const { h: harness, base, owner, mia, lee, outsider, drive } = await sharingTeam();
  for (const { key } of [owner, mia, lee]) {
    const listed = await harness.get(`${base}/folders?limit=100`, { key });
    const directory = await harness.get(`${base}/pages`, { key });
    // Two Personal Drives share a name and can share a time, so compare by ID.
    const [inList, inDirectory] = [listed, directory].map((answer) =>
      answer.field("folders").toSorted((left, right) => left.id.localeCompare(right.id)),
    );
    expect(inList).toEqual(inDirectory);
  }
  const admin = await harness.get(`${base}/folders?q=alone`, { key: owner.key });
  expect(names(admin.field("folders"))).toEqual(["Alone"]);
  expect((await harness.get(`${base}/folders?q=alone`, { key: lee.key })).field("folders")).toEqual(
    [],
  );
  expect((await harness.get(`${base}/folders`, { key: outsider.key })).status).toBe(404);
  const inside = `${base}/folders?parent=${drive.id}`;
  expect((await harness.get(inside, { key: outsider.key })).status).toBe(404);
  const own = `/api/workspaces/current/folders?parent=${drive.id}`;
  expect((await harness.get(own, { key: outsider.key })).status).toBe(404);
  expect((await harness.get(`${base}/folders?parent=fd_missing`, { key: mia.key })).status).toBe(
    404,
  );
});

it("answers a folder with the same trail as the directory", async () => {
  const fixture = await sharingTeam();
  const { h: harness, base, mia, lee, drive, nested } = fixture;
  const trail = async (key: string, id: string): Promise<object[]> => {
    const detail = (await harness.get(`/api/folders/${id}`, { key })).field("breadcrumb");
    const directory = await harness.get(`${base}/pages?folder=${id}`, { key });
    expect(detail).toEqual(directory.field("breadcrumb"));
    return detail;
  };
  const full = [
    { id: drive.id, name: "Drive", kind: "drive" },
    { id: nested.id, name: "Nested", kind: "folder" },
  ];
  expect(await trail(lee.key, nested.id)).toEqual(full);
  const members = `/api/folders/${nested.id}/members`;
  const json = { email: "nia@acme.com", role: "viewer" };
  const invited = await harness.post(`${base}/members`, {
    key: fixture.owner.key,
    json: { emails: [json.email] },
  });
  expect(invited.status).toBe(201);
  const nia = await harness.user(json.email);
  expect((await harness.post(members, { key: mia.key, json })).status).toBe(201);
  expect(await trail(nia.key, nested.id)).toEqual(full.slice(1));
  const shown = (await harness.get(`${base}/folders`, { key: nia.key }))
    .field("folders")
    .find(({ id }) => id === nested.id);
  expect(shown).toMatchObject({ parentId: null });
});
