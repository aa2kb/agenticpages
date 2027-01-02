/** Shared with me, shared by me and both: one definition for the directory, the page rows and the folder list. */
import { expect, it } from "vitest";

import { names, namesIn, sharingTeam } from "../../support/sharing-fixture";

const fromMia = ["Drive page", "Invited page", "Nested page", "Public page", "Team page"];

it("lists what is shared with me and by me, the same way in every list", async () => {
  const fixture = await sharingTeam();
  const { base, mia, lee } = fixture;
  const view = async (
    reader: typeof mia,
    name: string,
  ): Promise<Awaited<ReturnType<typeof namesIn>>> =>
    namesIn(fixture, reader, { base, query: `view=${name}` });

  expect(await view(mia, "shared-by-me")).toEqual({
    pages: fromMia,
    folders: ["Drive", "Nested"],
  });
  expect(await view(lee, "shared-with-me")).toEqual({
    pages: fromMia,
    folders: ["Drive", "Nested"],
  });
  expect(await view(lee, "shared-by-me")).toEqual({
    pages: ["Lee page"],
    folders: ["By Lee", "Lee drive"],
  });
  expect(await view(mia, "shared-with-me")).toEqual({
    pages: ["Lee page"],
    folders: ["By Lee", "Lee drive"],
  });
  const all = {
    pages: [...fromMia, "Lee page"].toSorted(),
    folders: ["By Lee", "Drive", "Lee drive", "Nested"],
  };
  expect(await view(mia, "shared")).toEqual(all);
  expect(await view(lee, "shared")).toEqual(all);
});

it("does not count what an administrator sees only as administrator", async () => {
  const fixture = await sharingTeam();
  const { base, owner } = fixture;
  const pages = ["Public page", "Team page"];
  for (const view of ["shared", "shared-with-me"]) {
    expect(await namesIn(fixture, owner, { base, query: `view=${view}` })).toEqual({
      pages,
      folders: [],
    });
  }
  const mine = await namesIn(fixture, owner, { base, query: "view=shared-by-me" });
  expect(mine).toEqual({ pages: [], folders: [] });
  const everything = await fixture.h.get(`${base}/pages?view=sites`, { key: owner.key });
  expect(names(everything.field("pages"))).toContain("Drive page");
});

it("puts every page in the owner's shared-by-me into shared-with-me of each member who can open it", async () => {
  const fixture = await sharingTeam();
  const { h: harness, base, mia, lee } = fixture;
  for (const [author, reader] of [
    [mia, lee],
    [lee, mia],
  ] as const) {
    const byMe = await harness.get(`${base}/pages/rows?view=shared-by-me`, { key: author.key });
    const withMe = await harness.get(`${base}/pages/rows?view=shared-with-me`, { key: reader.key });
    const opened = [];
    for (const { id } of byMe.field("pages")) {
      const { status } = await harness.get(`/api/sites/${id}`, { key: reader.key });
      if (status === 200) opened.push(id);
    }
    expect(opened.length).toBeGreaterThan(0);
    const listed = withMe.field("pages").map(({ id }) => id);
    expect(listed.toSorted()).toEqual(opened.toSorted());
  }
});

it("shows a page once, and pages it with an exact total", async () => {
  const { h: harness, base, lee } = await sharingTeam();
  const seen = [];
  for (const page of [1, 2, 3]) {
    const answer = await harness.get(
      `${base}/pages/rows?view=shared&sort=name&limit=2&page=${page}`,
      { key: lee.key },
    );
    expect(answer.field("page")).toMatchObject({ total: 6, pages: 3 });
    seen.push(...names(answer.field("pages")));
  }
  expect(seen).toEqual([
    "Drive page",
    "Invited page",
    "Lee page",
    "Nested page",
    "Public page",
    "Team page",
  ]);
});
