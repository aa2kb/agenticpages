import { expect, it } from "vitest";

import { threadUrl } from "../../../lib/services/thread-url";
import { openShell } from "../../support/open-shell";
import type { ServeHarness } from "../../support/testkit";
import { addDomain, fetchHost, makeServeHarness, seedSite } from "../../support/testkit";
import { createWorkspaceViewerFixture } from "../../support/workspace-viewer-fixture";

const id = "cm_a1b2c3d4e5f6g7h8";

/** The same page behind each style of viewer address. */
async function pageAt(style: string): Promise<{ harness: ServeHarness; root: string }> {
  if (style === "workspace") {
    const { h: harness } = await createWorkspaceViewerFixture();
    return { harness, root: "https://sprinklr.agenticpages.test/table" };
  }
  const harness = makeServeHarness({ SOURCE_SITES: "acme" });
  await seedSite(harness);
  return { harness, root: "https://acme.agenticpages.test" };
}

it.each(["workspace", "page subdomain"])("opens a thread link on a %s address", async (style) => {
  const { harness, root } = await pageAt(style);
  const readEntry = async (address: string): Promise<[string | null, string | null]> => {
    const { entry } = await openShell(harness, address);
    return [entry.get("thread"), entry.get("path")];
  };
  const link = (path: string | null): string => threadUrl(root, { id, path });
  expect(await readEntry(link(null))).toEqual([id, "/"]);
  expect(await readEntry(link("/nested/?slide=2&q=a%20b+c#chart"))).toEqual([
    id,
    "/nested/?slide=2&q=a%20b+c#chart",
  ]);
  expect(await readEntry(`${root}/nested/?a&ap-thread=${id}&&b=%2F&ap-threads=1#x`)).toEqual([
    id,
    "/nested/?a&&b=%2F&ap-threads=1#x",
  ]);
  const { entry } = await openShell(harness, `${root}/nested/?slide=2#chart`);
  expect([...entry.keys()]).toEqual(["proof", "path"]);
  expect(entry.get("path")).toBe("/nested/?slide=2#chart");
});

it.each(["workspace", "page subdomain"])("ignores other values on a %s address", async (style) => {
  const { harness, root } = await pageAt(style);
  for (const value of ["", "cm_1", `${id}9`, `st_${id.slice(3)}`, id.toUpperCase(), `${id}%0A`]) {
    const { entry } = await openShell(harness, `${root}/nested/?ap-thread=${value}&slide=2`);
    expect([...entry.keys()], value).toEqual(["proof", "path"]);
    expect(entry.get("path"), value).toBe("/nested/?slide=2");
  }
});

it("keeps the link in the address bar until the reader goes elsewhere", async () => {
  const { harness, root } = await pageAt("workspace");
  const link = threadUrl(root, { id, path: "/nested/?slide=2" });
  const { entry, report } = await openShell(harness, link);
  expect(report(entry.get("path")!)).toBe(link);
  expect(report("/nested/?slide=3")).toBe(`${root}/nested/?slide=3`);
});

it("keeps the thread when a customer domain sends the reader to the workspace", async () => {
  const { h: harness, site } = await createWorkspaceViewerFixture();
  await addDomain(harness, site.id, { hostname: "pages.example.org" });
  const moved = await fetchHost(harness, "pages.example.org", {
    path: `/nested/?ap-thread=${id}`,
    headers: { "sec-fetch-dest": "document", "sec-fetch-mode": "navigate" },
  });
  expect(moved.headers.get("location")).toBe(
    `https://sprinklr.agenticpages.test/table/nested/?ap-thread=${id}`,
  );
});
