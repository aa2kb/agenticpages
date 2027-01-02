import { expect } from "vitest";

import type { TestUser } from "./harness";
import type { Fields } from "./read-response";
import { team } from "./team-fixture";

type Team = Awaited<ReturnType<typeof team>>;
type FolderInput = { name: string; kind?: string; parentId?: string };
type Reader = Pick<TestUser, "key">;
type Query = { base: string; query: string };

/** Create a folder or drive and return it. */
export async function createFolder(
  { h: harness, ws }: Team,
  key: string,
  json: FolderInput,
): Promise<Fields["folder"]> {
  const created = await harness.post(`/api/workspaces/${ws.id}/folders`, { key, json });
  expect(created.status).toBe(201);
  return created.field("folder");
}

/** Invite one person to a page, without an email. */
export async function invite(
  { h: harness }: Team,
  key: string,
  { id, email }: { id: string; email: string },
): Promise<void> {
  const json = { email, notify: false, role: "view" };
  expect((await harness.post(`/api/sites/${id}/shares`, { key, json })).status).toBe(201);
}

/** Add one workspace member to a folder or drive. */
export async function addToFolder(
  { h: harness }: Team,
  key: string,
  { id, email }: { id: string; email: string },
): Promise<void> {
  const json = { email, role: "editor" };
  expect((await harness.post(`/api/folders/${id}/members`, { key, json })).status).toBe(201);
}

/** The names in one directory view, folders first, as both page lists and the folder list give them. */
export async function namesIn(
  { h: harness }: Team,
  { key }: Reader,
  { base, query }: Query,
): Promise<{ pages: string[]; folders: string[] }> {
  const directory = await harness.get(`${base}/pages?${query}`, { key });
  const rows = await harness.get(`${base}/pages/rows?${query}&limit=100`, { key });
  const folders = await harness.get(`${base}/folders?${query}&limit=100`, { key });
  const answer = {
    pages: names(rows.field("pages")).toSorted(),
    folders: names(folders.field("folders")).toSorted(),
  };
  expect({
    pages: names(directory.field("pages")).toSorted(),
    folders: names(directory.field("folders")).toSorted(),
  }).toEqual(answer);
  expect(rows.field("page").total).toBe(answer.pages.length);
  expect(folders.field("page").total).toBe(answer.folders.length);
  return answer;
}

/** The `name` of every item of a list, in its order. */
export function names(list: readonly Record<string, unknown>[]): string[] {
  return list.map(({ name }) => String(name));
}

/** Drives, folders and pages of every kind of sharing, owned by mia and lee. */
export async function sharingTeam(): Promise<
  Team & { base: string; drive: Fields["folder"]; nested: Fields["folder"] }
> {
  const fixture = await team();
  const { ws, mia, lee, page } = fixture;
  const drive = await createFolder(fixture, mia.key, { name: "Drive", kind: "drive" });
  await addToFolder(fixture, mia.key, { id: drive.id, email: lee.user.email });
  const nested = await createFolder(fixture, mia.key, { name: "Nested", parentId: drive.id });
  const alone = await createFolder(fixture, mia.key, { name: "Alone" });
  const leeDrive = await createFolder(fixture, lee.key, { name: "Lee drive", kind: "drive" });
  await addToFolder(fixture, lee.key, { id: leeDrive.id, email: mia.user.email });
  const byLee = await createFolder(fixture, lee.key, { name: "By Lee", parentId: leeDrive.id });
  await page(mia.key, { name: "Private" });
  await page(mia.key, { name: "Alone page", folderId: alone.id });
  await page(mia.key, { name: "Team page", accessLevel: "workspace" });
  await page(mia.key, { name: "Public page", accessLevel: "public" });
  await page(mia.key, { name: "Drive page", folderId: drive.id });
  await page(mia.key, { name: "Nested page", folderId: nested.id });
  await page(lee.key, { name: "Lee page", folderId: byLee.id });
  const invited = await page(mia.key, { name: "Invited page" });
  await invite(fixture, mia.key, { id: invited.id, email: lee.user.email });
  const old = await page(mia.key, { name: "Old page", accessLevel: "workspace" });
  const archived = await fixture.h.post(`/api/sites/${old.id}/archive`, { key: mia.key });
  expect(archived.status).toBe(200);
  return { ...fixture, base: `/api/workspaces/${ws.id}`, drive, nested };
}
