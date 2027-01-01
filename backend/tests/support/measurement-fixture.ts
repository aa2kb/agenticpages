import { eq } from "drizzle-orm";

import type { Site } from "../../db/schema";
import { sites } from "../../db/schema";
import type { TestResponse } from "./harness";
import type { Fetched, ServeHarness } from "./testkit";
import { fetchHost, makeServeHarness, seedSite } from "./testkit";

type MeasurementOptions = { path?: string; headers?: Record<string, string> };
type Measurement = {
  h: ServeHarness;
  enable: (settings: { enabled: boolean }) => Promise<TestResponse>;
  send: (data: unknown, cookie?: string, options?: MeasurementOptions) => Promise<Fetched>;
  report: (q: string, k?: string) => Promise<TestResponse>;
  timeline: (email: string) => Promise<TestResponse>;
  invite: (email: string) => Promise<TestResponse>;
  metric: (name: string) => Promise<TestResponse>;
  directory: () => Promise<TestResponse>;
  dashboard: (q: string, k?: string) => Promise<TestResponse>;
  site: Site;
  view: {
    kind: string;
    file: string | undefined;
    viewport: string;
    source: string;
    session: string;
    browser: string;
    version: number;
    view: string;
  };
  click: {
    kind: string;
    target: string;
    id: string;
    session: string;
    browser: string;
    version: number;
    view: string;
  };
};

const host = "acme.agenticpages.test";
function submitMeasurement(harness: ServeHarness): Measurement["send"] {
  return (
    data: unknown,
    cookie = "",
    { path = "measure", headers = {} }: MeasurementOptions = {},
  ): Promise<Fetched> => {
    const body = JSON.stringify(data);
    return fetchHost(harness, host, {
      path: `/__ap/${path}`,
      method: "POST",
      body,
      headers: {
        origin: `https://${host}`,
        "content-type": "application/json",
        "content-length": String(body.length),
        cookie,
        ...headers,
      },
    });
  };
}
/** Build isolated test data and scoped requests for measurement. */
export async function createMeasurementFixture(
  access: "public" | "gated" = "public",
): Promise<Measurement> {
  const harness = makeServeHarness();
  const { key } = await harness.user();
  const ws = (await harness.post("/api/workspaces", { key, json: { name: "Acme" } })).field(
    "workspace",
  );
  const { site } = await seedSite(harness, { analytics: true, access });
  await harness.db.update(sites).set({ workspaceId: ws.id }).where(eq(sites.id, site.id));
  const base = `/api/workspaces/${ws.id}`;
  const enable = ({ enabled: flag }: { enabled: boolean }): Promise<TestResponse> =>
    harness.patch(base, { key, json: { analyticsEnabled: true, detailedAnalytics: flag } });
  const report = (query: string, requestKey = key): Promise<TestResponse> =>
    harness.get(`${base}/reports?${query}`, { key: requestKey });
  const submitRequest = submitMeasurement(harness);
  const file = /data-file="([^"]+)"/.exec((await fetchHost(harness, host)).text)?.[1];
  const common = {
    session: crypto.randomUUID(),
    browser: crypto.randomUUID(),
    version: 1,
    view: crypto.randomUUID(),
  };
  return {
    h: harness,
    enable,
    send: submitRequest,
    report,
    timeline: (email: string) =>
      harness.get(`${base}/visitors/${encodeURIComponent(email)}/timeline`, { key }),
    invite: (email: string) =>
      harness.post(`/api/sites/${site.id}/shares`, { key, json: { email, notify: false } }),
    metric: (name: string) => harness.get(`${base}/pages/metrics/${name}?ids=${site.id}`, { key }),
    directory: () => harness.get(`${base}/pages?activity=30&view=sites`, { key }),
    dashboard: (query: string, requestKey = key) =>
      harness.get(`${base}/dashboard/traffic?${query}`, { key: requestKey }),
    site,
    view: { ...common, kind: "view", file, viewport: "Small", source: "Direct" },
    click: { ...common, kind: "click", target: "Link #1", id: crypto.randomUUID() },
  };
}
