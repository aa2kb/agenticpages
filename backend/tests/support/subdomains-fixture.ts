import type { TestResponse, Harness } from "./harness";
import { makeHarness } from "./harness";
import type { Fields } from "./read-response";

/** Build isolated test data and scoped requests for subdomains. */
export async function createSubdomainsFixture(): Promise<{
  h: Harness;
  key: string;
  ws: Fields["workspace"];
  site: Fields["site"];
  create: (subdomain: string, token?: string) => Promise<Fields["site"]>;
  renameWs: (workspaceSubdomain: string, token?: string) => Promise<TestResponse>;
  renameSite: (siteSubdomain: string, id?: string, token?: string) => Promise<TestResponse>;
  read: () => Promise<Fields["site"]>;
}> {
  const harness = makeHarness();
  const { key } = await harness.user();
  const ws = (await harness.get("/api/workspaces/current", { key })).field("workspace");
  const createSite = async (subdomain: string, token = key): Promise<Fields["site"]> =>
    (await harness.post("/api/sites", { key: token, json: { subdomain } })).field("site");
  const site = await createSite("original");
  const renameWs = (workspaceSubdomain: string, token = key): Promise<TestResponse> =>
    harness.patch("/api/workspaces/current", {
      key: token,
      json: { workspaceSubdomain, confirmSubdomain: workspaceSubdomain },
    });
  const renameSite = (siteSubdomain: string, id = site.id, token = key): Promise<TestResponse> =>
    harness.patch(`/api/sites/${id}`, { key: token, json: { siteSubdomain } });
  const readResource = async (): Promise<Fields["site"]> =>
    (await harness.get(`/api/sites/${site.id}`, { key })).field("site");
  return {
    h: harness,
    key,
    ws,
    site,
    create: createSite,
    renameWs,
    renameSite,
    read: readResource,
  };
}
