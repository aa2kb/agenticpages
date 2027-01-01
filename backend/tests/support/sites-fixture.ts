import type { TestUser, Harness } from "./harness";
import { makeHarness } from "./harness";
import type { Fields } from "./read-response";

/** Build isolated test data and scoped requests for sites. */
export async function createSitesFixture(): Promise<{
  h: Harness;
  owner: TestUser;
  other: TestUser;
  admin: TestUser;
  create: (key: string, json?: object) => Promise<Fields["site"]>;
}> {
  const harness = makeHarness();
  const owner = await harness.user("owner@example.com");
  const other = await harness.user("other@example.com");
  const admin = await harness.user("admin@example.com");
  const createSite = async (key: string, json: object = {}): Promise<Fields["site"]> =>
    (await harness.post("/api/sites", { key, json })).field("site");
  return { h: harness, owner, other, admin, create: createSite };
}
