/** How commands find a page by name: also someone else's, in the chosen workspace, never one of several. */
import { expect, it } from "vitest";

import { discussionReplies } from "../../src/replies/discussion";
import { cliFixture } from "../support/cli-fixture";
import type { RunCommand } from "../support/cli-fixture";

type Member = { readonly key: string };
type Workspace = {
  readonly server: Awaited<ReturnType<typeof cliFixture>>["server"];
  readonly cli: RunCommand;
  readonly owner: Member;
  readonly mia: Member;
  readonly id: string;
  /** Adds a page of the owner that every member can open. */
  readonly page: (name: string, subdomain: string) => Promise<string>;
};

/** A workspace with a member, where the owner has the pages. Mia works in her own workspace by default. */
async function sharedWorkspace(): Promise<Workspace> {
  const { server, cli } = await cliFixture();
  const owner = await server.user("owner@acme.com");
  const made = await server.post("/api/workspaces", { key: owner.key, json: { name: "Acme" } });
  const { id } = made.field("workspace");
  const json = { emails: ["mia@acme.com"] };
  await server.post(`/api/workspaces/${id}/members`, { key: owner.key, json });
  const mia = await server.user("mia@acme.com");
  const own = await server.post("/api/workspaces", { key: mia.key, json: { name: "Own" } });
  await cli(["workspaces", "switch", own.field("workspace").id], mia);
  const page = async (name: string, subdomain: string): Promise<string> => {
    const created = await server.post("/api/sites", {
      key: owner.key,
      json: { name, subdomain, workspaceId: id, accessLevel: "workspace" },
    });
    expect(created.status).toBe(201);
    return created.field("site").id;
  };
  return { server, cli, owner, mia, id, page };
}

it("finds a page that someone else owns in the inbox of the chosen workspace", async () => {
  const { server, cli, owner, mia, id, page } = await sharedWorkspace();
  const plan = await page("Q3 Review", "acme-q3");
  await cli(["comments", "add", "acme-q3", "About the plan"], owner);
  await page("Other", "acme-other");
  await cli(["comments", "add", "acme-other", "Something else"], owner);
  for (const site of ["Q3 review", "acme-q3", plan]) {
    const inbox = await cli(["comments", "inbox", "--site", site, "--workspace", id], mia);
    expect(inbox.stdout, `${site} ${inbox.stderr}`).toContain("About the plan");
    expect(inbox.stdout).not.toContain("Something else");
  }
  const elsewhere = await cli(["comments", "inbox", "--site", "Q3 review"], mia);
  expect(elsewhere.code).toBe(4);
  expect(elsewhere.stderr).toContain("--workspace");

  await server.post(`/api/sites/${plan}/archive`, { key: owner.key });
  const archived = ["comments", "inbox", "--site", "Q3 Review", "--workspace", id];
  expect((await cli(archived, owner)).stdout).toContain("About the plan");
  expect((await cli(archived, mia)).code).toBe(4);
});

it("lists the matching ids when a name means more than one page", async () => {
  const { server, cli, owner, mia, id, page } = await sharedWorkspace();
  const ids = [await page("Plan", "acme-plan-1"), await page("Plan", "acme-plan-2")];
  const wanted = ["--workspace", id];
  for (const command of [
    ["comments", "inbox", "--site", "plan", ...wanted],
    ["comments", "add", "plan", "Which one?", ...wanted],
    ["pages", "open", "plan", ...wanted],
  ]) {
    const refused = await cli(command, mia);
    expect(refused.code).not.toBe(0);
    for (const site of ids) expect(refused.stderr).toContain(site);
  }
  const own = await cli(["sites", "get", "plan", ...wanted], owner);
  expect(own.code).not.toBe(0);
  for (const site of ids) expect(own.stderr).toContain(site);
  // An address is unique, so it wins over the names.
  const named = await page("Other", "plan");
  const opened = await cli(["pages", "open", "plan", ...wanted, "--json"], mia);
  expect(opened.stdout).toContain(named);
  const comments = await server.get(`/api/workspaces/${id}/comments`, { key: owner.key });
  expect(comments.field("groups")).toEqual([]);
});

it("takes --workspace for the page of a comment and for opening a page", async () => {
  const { cli, mia, id, page } = await sharedWorkspace();
  await page("Q3 Review", "acme-q3");
  const wanted = ["--workspace", id];
  const opened = await cli(["pages", "open", "Q3 Review", ...wanted], mia);
  expect(opened.stdout, opened.stderr).toContain("acme-q3");
  const added = await cli(
    ["comments", "add", "Q3 Review", "Move this", "--pin", "0.5,120", ...wanted, "--json"],
    mia,
  );
  expect(added.json(discussionReplies.threadDetail).thread).toMatchObject({
    body: "Move this",
    pin: { x: 0.5, y: 120 },
  });
  const listed = await cli(["comments", "list", "Q3 Review", ...wanted], mia);
  expect(listed.stdout).toContain("Move this");
  // Without the flag the address works in every workspace.
  expect((await cli(["comments", "list", "acme-q3"], mia)).stdout).toContain("Move this");
  expect((await cli(["comments", "list", "Q3 Review"], mia)).code).toBe(4);
  const wrong = await cli(["comments", "add", "acme-q3", "No", "--pin", "2,abc"], mia);
  expect(wrong.code).toBe(2);
});

it("takes a copied link for the page, in its workspace or at its own address", async () => {
  const { cli, mia, page } = await sharedWorkspace();
  const id = await page("Q3 Review", "acme-q3");
  const inWorkspace = "https://acme.agenticpages.dev/acme-q3";
  const ownAddress = "https://acme-q3.agenticpages.dev/pricing";
  for (const [index, link] of [
    inWorkspace,
    `${inWorkspace}/pricing?a=1#top`,
    ownAddress,
  ].entries()) {
    const added = await cli(["comments", "add", link, `Note ${index}`], mia);
    expect(added.stdout, `${link} ${added.stderr}`).toContain("Posted");
    expect((await cli(["comments", "list", link], mia)).stdout).toContain(`Note ${index}`);
    expect((await cli(["pages", "open", link, "--json"], mia)).stdout).toContain(id);
  }
  const missing = await cli(["comments", "list", `${inWorkspace}-none`], mia);
  expect(missing.code).toBe(4);
});
