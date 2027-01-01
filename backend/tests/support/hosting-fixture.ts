import type { Mock } from "vitest";
import { vi } from "vitest";

import { parseJson } from "../../lib/helpers/parse-json";
import { serve } from "../../lib/hosting/router";
import { FakeR2 } from "./env";

type RequestOptions = { method?: string; accept?: string };
type Hosting = {
  env: { SITES: R2Bucket; ROUTES: KVNamespace };
  storage: FakeR2;
  records: Map<string, string>;
  kv: {
    put: Mock<(key: string, value: string) => Promise<void>>;
    delete: Mock<(key: string) => Promise<void>>;
    get: Mock<(key: string) => Promise<unknown>>;
  };
  request: (path: string, host?: string, options?: RequestOptions) => Promise<Response>;
};

/** Isolate route records and published objects for one router test. */
export function createHostingFixture(): Hosting {
  const storage = new FakeR2();
  const records = new Map<string, string>();
  const kv = {
    put: vi.fn(async (key: string, value: string) => {
      records.set(key, value);
    }),
    delete: vi.fn(async (key: string) => {
      records.delete(key);
    }),
    get: vi.fn(async (key: string) => parseJson(records.get(key) ?? "null")),
  };
  const env = { SITES: storage as unknown as R2Bucket, ROUTES: kv as unknown as KVNamespace };
  const request = (
    path: string,
    host = "one.test",
    { method = "GET", accept = "text/html" }: RequestOptions = {},
  ): Promise<Response> =>
    serve(
      new Request(`https://${host}${path}`, {
        method,
        headers: { accept, "x-forwarded-host": "two.test" },
      }),
      env,
    );
  return { env, storage, records, kv, request };
}
