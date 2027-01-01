import { files } from "../../db/schema";
import { createFilesFixture } from "./files-fixture";
import type { TestResponse, TestUser, Harness } from "./harness";
import type { Fields, Bodies } from "./read-response";

type TransferOptions = { action?: string; version?: number; token?: string };
type DraftFixture = {
  h: Harness;
  key: string;
  other: TestUser;
  url: string;
  path: (version: number) => string;
  list: (version: number) => Promise<Bodies["files"]>;
  transfer: (from: string, to: string, options?: TransferOptions) => Promise<TestResponse>;
  activate: (version: number, expectedActive: number) => Promise<TestResponse>;
  upload: Awaited<ReturnType<typeof createFilesFixture>>["upload"];
  clone: () => Promise<Fields["version"]>;
  draft: Fields["version"];
};

/** Build isolated test data and scoped requests for draft. */
export async function createDraftFixture(): Promise<DraftFixture> {
  const {
    h: harness,
    owner: { key },
    other,
    site,
    upload,
  } = await createFilesFixture();
  const url = `/api/sites/${site.id}`;
  const path = (version: number): string => `${url}/versions/${version}/files`;
  const listItems = async (version: number): Promise<Bodies["files"]> =>
    (await harness.get(path(version), { key })).body("files");
  const transfer = (
    from: string,
    to: string,
    { action = "move", version = 1, token = key }: TransferOptions = {},
  ): Promise<TestResponse> =>
    harness.post(`${path(version)}/transfer`, { key: token, json: { action, from, to } });
  const activate = (version: number, expectedActive: number): Promise<TestResponse> =>
    harness.put(`${url}/active-version`, { key, json: { version, expectedActive } });
  await upload(key, [
    ["a_%/index.html", "home"],
    ["a_%/b/c.js", "abc"],
    ["aXX/x", "x"],
    ["file", "ok"],
  ]);
  await harness.db.update(files).set({ createdAt: new Date(1000) });
  const clone = async (): Promise<Fields["version"]> =>
    (await harness.post(`${url}/versions?baseVersion=0`, { key })).field("version");
  const draft = await clone();
  return {
    h: harness,
    key,
    other,
    url,
    path,
    list: listItems,
    transfer,
    activate,
    upload,
    clone,
    draft,
  };
}
