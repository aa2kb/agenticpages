import { expect, it } from "vitest";

import { COMPOSITE_TOOLS } from "../../../lib/agent/composite/composite-tools";
import type { ApiRequest, ApiResult } from "../../../lib/agent/tool-types";
import { required } from "../../support/required";

function mockSiteReply({ method, path }: ApiRequest): ApiResult {
  const endpoint = `${method} ${path}`;
  if (endpoint === "GET /api/sites") {
    return {
      status: 200,
      data: { sites: [], page: { total: 0, page: 1, limit: 100, pages: 1 } },
    };
  }
  if (endpoint === "POST /api/sites") {
    return {
      status: 201,
      data: {
        site: {
          id: "st_1",
          name: "demo",
          subdomain: "demo",
          host: "demo.agenticpages.test",
          url: "https://demo.agenticpages.test",
        },
      },
    };
  }
  if (method === "PUT" && path.includes("/files/")) return { status: 200, data: { ok: true } };
  if (method === "PUT" && path === "/api/sites/st_1/active-version") {
    return { status: 200, data: { site: { id: "st_1" } } };
  }
  if (method === "GET" && path === "/api/sites/st_1") {
    return {
      status: 200,
      data: {
        site: {
          id: "st_1",
          name: "demo",
          url: "https://demo.agenticpages.test",
          host: "demo.agenticpages.test",
        },
      },
    };
  }
  return { status: 404, data: { error: { code: "not_found", message: path } } };
}
function fakeApi(): {
  call: (req: ApiRequest) => Promise<ApiResult>;
  requests: (ApiRequest & { bodyText: string | undefined })[];
} {
  const requests: (ApiRequest & { bodyText: string | undefined })[] = [];
  let version = 0;
  const call = async (req: ApiRequest): Promise<ApiResult> => {
    const bodyText = req.body == null ? undefined : await new Response(req.body).text();
    requests.push({ ...req, bodyText });
    const { method, path } = req;
    if (method === "POST" && path === "/api/sites/st_1/versions") {
      return { status: 201, data: { version: { version: ++version, fileCount: 0 } } };
    }
    return mockSiteReply(req);
  };
  return { call, requests };
}
const publish = required(COMPOSITE_TOOLS.find((t) => t.name === "publish_site"));

it("creates the site, uploads utf8 and base64 files and makes the version live", async () => {
  const { call, requests } = fakeApi();
  const out = await publish.run(
    {
      site: "demo",
      files: [
        { path: "index.html", content: "<h1>Hi</h1>" },
        { path: "img/dot.png", content: btoa("PNG!"), encoding: "base64" },
      ],
    },
    call,
  );
  expect(out.data).toMatchObject({
    created: true,
    version: 1,
    files: 2,
    active: true,
    url: "https://demo.agenticpages.test",
  });
  const puts = requests.filter((r) => r.method === "PUT" && r.path.includes("/files/"));
  expect(puts.map((p) => p.path)).toEqual([
    "/api/sites/st_1/versions/1/files/index.html",
    "/api/sites/st_1/versions/1/files/img/dot.png",
  ]);
  expect(puts[0]!.bodyText).toBe("<h1>Hi</h1>");
  expect(puts[1]!.bodyText).toBe("PNG!");
  expect(requests.find((r) => r.path === "/api/sites/st_1/versions")?.query).toEqual({
    empty: "true",
  });
  expect(
    requests.some(
      (response) =>
        response.path === "/api/sites/st_1/active-version" &&
        JSON.stringify(response.json) === '{"version":1}',
    ),
  ).toBe(true);
});

it("does not create a site when create is false, and does not activate when asked not to", async () => {
  const { call } = fakeApi();
  await expect(
    publish.run({ site: "demo", create: false, files: [{ path: "a.html", content: "x" }] }, call),
  ).rejects.toMatchObject({ result: { status: 404 } });
  const { call: call2, requests } = fakeApi();
  const out = await publish.run(
    { site: "demo", activate: false, files: [{ path: "a.html", content: "x" }] },
    call2,
  );
  expect(out.data).toMatchObject({ active: false });
  expect(requests.some((r) => r.path.endsWith("/active-version"))).toBe(false);
});

it("refuses bad input before calling the API", async () => {
  const { call, requests } = fakeApi();
  for (const files of [
    [],
    "x",
    [{ path: "a" }],
    [{ path: "a", content: "!!!", encoding: "base64" }],
    [{ path: "a", content: "x", encoding: "latin1" }],
  ]) {
    await expect(publish.run({ site: "demo", files }, call)).rejects.toMatchObject({
      result: { status: 400 },
    });
  }
  expect(requests).toHaveLength(0);
});
