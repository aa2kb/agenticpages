import { expect } from "vitest";

import type { TestResponse, Harness } from "./harness";
import { makeHarness } from "./harness";
import type { Fields } from "./read-response";

const path = "/api/reader/invite";
const app = { origin: "https://app.agenticpages.test", "x-ap-csrf": "1" };
const email = "guest@example.org";
/** Build isolated test data and scoped requests for invitations. */
export async function createInvitationsFixture(accessLevel = "private"): Promise<{
  h: Harness;
  key: string;
  ws: Fields["workspace"];
  site: Fields["site"];
  base: string;
  send: (emails?: string[], role?: string) => Promise<TestResponse>;
  secret: () => string;
  open: (token?: string) => Promise<TestResponse>;
  enter: () => Promise<{ cookie: string; origin: string; "x-ap-csrf": string }>;
  create: (name: string) => Promise<Fields["site"]>;
}> {
  const harness = makeHarness();
  const { key } = await harness.user("owner@company.test");
  const ws = (await harness.post("/api/workspaces", { key, json: { name: "Demo" } })).field(
    "workspace",
  );
  const createSite = async (name: string): Promise<Fields["site"]> =>
    (
      await harness.post("/api/sites", { key, json: { workspaceId: ws.id, name, accessLevel } })
    ).field("site");
  const site = await createSite("Demo page");
  const base = `/api/sites/${site.id}`;
  const submitRequest = (emails = [email], role = "comment"): Promise<TestResponse> =>
    harness.post(`${base}/shares/send`, { key, json: { emails, role } });
  const secret = (): string => harness.sent.at(-1)!.text.split("/invite#")[1]!.slice(0, 43);
  const open = (token = secret()): Promise<TestResponse> =>
    harness.post(path, { headers: app, json: { token } });
  const enter = async (): Promise<{ cookie: string; origin: string; "x-ap-csrf": string }> => {
    const res = await open();
    expect(res.status, JSON.stringify(res.data)).toBe(200);
    expect(res.field("viewerUrl")).toBe(site.viewerUrl);
    const cookie = res.headers.get("set-cookie")!;
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    return { ...app, cookie: cookie.split(";")[0]! };
  };
  return {
    h: harness,
    key,
    ws,
    site,
    base,
    send: submitRequest,
    secret,
    open,
    enter,
    create: createSite,
  };
}
