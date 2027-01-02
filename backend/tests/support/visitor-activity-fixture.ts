import { expect } from "vitest";

import type { TestResponse, Harness } from "./harness";
import { makeHarness } from "./harness";
import { invitationMail, invitationToken, redeemWithCode } from "./invitation-mail";
import type { Fields } from "./read-response";

const email = "ana+demo@external.test";
const app = { origin: "https://app.agenticpages.test", "x-ap-csrf": "1" };
const phone = { "user-agent": "Mozilla/5.0 (iPhone) Version/17.1 Mobile Safari" };
type VisitorActivity = {
  h: Harness;
  key: string;
  ws: string;
  workspaceId: string;
  site: Fields["site"];
  base: string;
  path: string;
  create: (name: string, requestKey?: string) => Promise<Fields["site"]>;
  config: (settings: {
    detailedAnalytics: boolean;
    analyticsEnabled?: boolean;
  }) => Promise<TestResponse>;
  invite: (who?: string) => Promise<TestResponse>;
  token: () => string;
  pixel: () => URL;
  redeem: (value?: string, headers?: Record<string, string>) => Promise<TestResponse>;
  get: (url: string, k?: string) => Promise<TestResponse>;
  timeline: (q?: string) => Promise<TestResponse>;
  device: (q?: string) => Promise<TestResponse>;
  open: (cookie: string, headers?: Record<string, string>) => Promise<TestResponse>;
};
type Actions = Pick<
  VisitorActivity,
  "invite" | "token" | "pixel" | "redeem" | "get" | "timeline" | "device" | "open"
>;
function visitorActions({
  h: harness,
  key,
  ws,
  site,
  base,
  path,
}: Pick<VisitorActivity, "h" | "key" | "ws" | "site" | "base" | "path">): Actions {
  const invite = (who = email): Promise<TestResponse> =>
    harness.post(`${base}/shares/send`, { key, json: { emails: [who] } });
  const token = (): string => invitationToken(harness.sent);
  const pixel = (): URL => new URL(/src="([^"]+)"/.exec(invitationMail(harness.sent).html!)![1]!);
  const redeem = (value = token(), headers: Record<string, string> = {}): Promise<TestResponse> =>
    redeemWithCode(harness, value, { ...app, ...phone, ...headers });
  const getResource = (url: string, requestKey = key): Promise<TestResponse> =>
    harness.get(url, { key: requestKey });
  const timeline = (query = ""): Promise<TestResponse> => getResource(`${path}?${query}`);
  const device = (query = ""): Promise<TestResponse> => getResource(`${ws}/devices?${query}`);
  const open = (cookie: string, headers: Record<string, string> = {}): Promise<TestResponse> =>
    harness.get(`/api/view/${site.subdomain}`, { headers: { cookie, ...phone, ...headers } });
  return { invite, token, pixel, redeem, get: getResource, timeline, device, open };
}
/** Build isolated test data and scoped requests for visitor activity. */
export async function createVisitorActivityFixture({
  detailed = true,
}: { detailed?: boolean } = {}): Promise<VisitorActivity> {
  const harness = makeHarness();
  const { key } = await harness.user("owner@team.test");
  const workspaceId = (
    await harness.post("/api/workspaces", { key, json: { name: "Studio" } })
  ).field("workspace").id;
  const ws = `/api/workspaces/${workspaceId}`;
  const config = ({
    detailedAnalytics,
    analyticsEnabled = true,
  }: {
    detailedAnalytics: boolean;
    analyticsEnabled?: boolean;
  }): Promise<TestResponse> =>
    harness.patch(ws, { key, json: { detailedAnalytics, analyticsEnabled } });
  if (detailed) expect((await config({ detailedAnalytics: true })).status).toBe(200);
  const createSite = async (name: string, requestKey = key): Promise<Fields["site"]> =>
    (
      await harness.post("/api/sites", {
        key: requestKey,
        json: { workspaceId, name, accessLevel: "private" },
      })
    ).field("site");
  const site = await createSite("Test & demo");
  const base = `/api/sites/${site.id}`;
  const path = `${ws}/visitors/${encodeURIComponent(email)}/timeline`;
  return {
    h: harness,
    key,
    ws,
    workspaceId,
    site,
    base,
    path,
    create: createSite,
    config,
    ...visitorActions({ h: harness, key, ws, site, base, path }),
  };
}
