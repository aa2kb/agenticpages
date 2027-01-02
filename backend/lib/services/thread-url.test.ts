import { expect, it } from "vitest";

import { threadUrl } from "./thread-url";

const viewer = "https://acme.agenticpages.test/plan";

it("opens the page at the thread's path and names the thread", () => {
  const url = (path: string | null): string => threadUrl(viewer, { id: "cm_1", path });
  expect(url(null)).toBe(`${viewer}?ap-thread=cm_1`);
  expect(url("/")).toBe(`${viewer}?ap-thread=cm_1`);
  expect(url("/a/b.html")).toBe(`${viewer}/a/b.html?ap-thread=cm_1`);
  expect(url("/a?slide=2#chart")).toBe(`${viewer}/a?ap-thread=cm_1&slide=2#chart`);
});

it("never leaves the page's own address", () => {
  for (const path of ["//evil.test/x", "https://evil.test/x", "/../../x", "http://[", "a b"]) {
    const url = new URL(threadUrl(viewer, { id: "cm_1", path }));
    expect(url.origin, path).toBe("https://acme.agenticpages.test");
    expect(url.pathname.startsWith("/plan"), path).toBe(true);
  }
});
