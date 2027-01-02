/** Lists of pages, folders and drives, and the same answers for agents, without other people's addresses. */
import { expect, it } from "vitest";

import { callTool } from "../../support/mcp";
import { createFolder, invite } from "../../support/sharing-fixture";
import { team } from "../../support/team-fixture";

type Fixture = Awaited<ReturnType<typeof sharedDrive>>;
type Tool = { name: string; args: Record<string, string> };

/** A drive of mia with one page: kim can edit there, lee can only view. Sam has the page by invitation. */
async function sharedDrive(): Promise<
  Awaited<ReturnType<typeof team>> & {
    kim: { key: string };
    drive: { id: string };
    site: { id: string; subdomain: string };
  }
> {
  const fixture = await team();
  const { h: harness, ws, owner, mia, lee, outsider, page } = fixture;
  const json = { emails: ["kim@acme.com"] };
  const added = await harness.post(`/api/workspaces/${ws.id}/members`, { key: owner.key, json });
  expect(added.status).toBe(201);
  const kim = await harness.user("kim@acme.com");
  const drive = await createFolder(fixture, mia.key, { name: "Plans", kind: "drive" });
  const members = [
    { email: "kim@acme.com", role: "editor" },
    { email: lee.user.email, role: "viewer" },
  ];
  for (const member of members) {
    const path = `/api/folders/${drive.id}/members`;
    expect((await harness.post(path, { key: mia.key, json: member })).status).toBe(201);
  }
  const site = await page(mia.key, { name: "Plan", folderId: drive.id });
  await invite(fixture, mia.key, { id: site.id, email: outsider.user.email });
  return { ...fixture, kim, drive, site };
}

/** Each answer that names the people of the drive or of its page, as text. */
async function answersNaming(
  { h: harness }: Fixture,
  key: string,
  { paths, tools }: { paths: string[]; tools: Tool[] },
): Promise<Map<string, string>> {
  const answers = new Map<string, string>();
  for (const path of paths) {
    const answer = await harness.get(path, { key });
    const text = JSON.stringify(answer.data);
    expect(answer.status, `${path}: ${text}`).toBe(200);
    answers.set(path, text);
  }
  for (const tool of tools) {
    const { data, isError } = await callTool(harness, tool, key);
    const text = JSON.stringify(data);
    expect(isError, `${tool.name}: ${text}`).toBe(false);
    answers.set(tool.name, text);
  }
  return answers;
}

it("gives a viewer of a drive shortened addresses, and its editors full ones", async () => {
  const fixture = await sharedDrive();
  const { ws, kim, lee, drive, site } = fixture;
  const base = `/api/workspaces/${ws.id}`;
  const folders = {
    paths: [`${base}/drives`, `/api/folders/${drive.id}`, `${base}/folders?view=all`],
    tools: [
      { name: "list_drives", args: { ws: ws.id } },
      { name: "get_folder", args: { id: drive.id } },
    ],
  };
  const pages = {
    paths: [
      `${base}/pages?folder=${drive.id}`,
      `${base}/pages/metrics/owners?ids=${site.id}`,
      `/api/view/${site.subdomain}?track=false`,
    ],
    tools: [
      { name: "list_pages", args: { ws: ws.id, folder: drive.id } },
      { name: "get_page_metric", args: { ws: ws.id, metric: "owners", ids: site.id } },
      { name: "view_page", args: { label: site.subdomain } },
    ],
  };
  for (const source of [folders, pages]) {
    for (const [name, text] of await answersNaming(fixture, lee.key, source)) {
      expect(text, name).toContain("m•••@a•••.com");
      for (const email of ["mia@acme.com", "kim@acme.com"]) expect(text, name).not.toContain(email);
    }
    for (const [name, text] of await answersNaming(fixture, kim.key, source)) {
      expect(text, name).toContain("mia@acme.com");
      expect(text, name).not.toContain("•");
    }
  }
});

it("gives an invited guest the shortened address of a page's owner in every list", async () => {
  const fixture = await sharedDrive();
  const { h: harness, outsider, site } = fixture;
  const created = { key: outsider.key, json: { name: "Client" } };
  const own = (await harness.post("/api/workspaces", created)).field("workspace");
  const base = `/api/workspaces/${own.id}`;
  const shared = { ws: own.id, view: "shared-with-me" };
  const answers = await answersNaming(fixture, outsider.key, {
    paths: [
      `${base}/pages?view=shared-with-me`,
      `${base}/pages/rows?view=shared-with-me`,
      `/api/view/${site.subdomain}?track=false`,
    ],
    tools: [
      { name: "list_pages", args: shared },
      { name: "list_page_rows", args: shared },
      { name: "view_page", args: { label: site.subdomain } },
    ],
  });
  for (const [name, text] of answers) {
    expect(text, name).toContain("Plan");
    expect(text, name).not.toMatch(/(?:mia|kim|lee|owner)@acme\.com/u);
  }
});
