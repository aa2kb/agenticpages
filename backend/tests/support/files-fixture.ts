import type { TestResponse, TestUser, Harness } from "./harness";
import { makeHarness } from "./harness";
import type { Fields } from "./read-response";

/** Build isolated test data and scoped requests for files. */
export async function createFilesFixture(): Promise<{
  h: Harness;
  owner: TestUser;
  other: TestUser;
  admin: TestUser;
  site: Fields["site"];
  upload: (
    key: string,
    parts: [string, string | Uint8Array, string?][],
    version?: number,
  ) => Promise<TestResponse>;
}> {
  const harness = makeHarness();
  const owner = await harness.user("owner@example.com");
  const other = await harness.user("other@example.com");
  const admin = await harness.user("admin@example.com");
  const site = (
    await harness.post("/api/sites", { key: owner.key, json: { subdomain: "files-site" } })
  ).field("site");
  const upload = (
    key: string,
    parts: [string, string | Uint8Array, string?][],
    version = 0,
  ): Promise<TestResponse> => {
    const form = new FormData();
    for (const [name, data, type] of parts) {
      form.append(
        "files",
        new File(
          [typeof data === "string" ? data : new Uint8Array(data)],
          name,
          type ? { type } : undefined,
        ),
      );
    }
    return harness.post(`/api/sites/${site.id}/versions/${version}/upload`, { key, body: form });
  };
  return { h: harness, owner, other, admin, site, upload };
}
