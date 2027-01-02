import { toBase64Url } from "../../lib/helpers/ids";
import type { Bindings } from "../../lib/types";
/** Test bindings: isolated PostgreSQL (real migrations), a Map-backed R2, a recording email sender. */
import { createTestPool } from "./postgres";

export type SentEmail = { to: string; subject: string; text: string; html?: string | undefined };

/** Bindings to replace. `undefined` takes one away. */
export type Overrides = { [K in keyof Bindings]?: Bindings[K] | undefined };

async function readObjectBytes(
  value: ArrayBuffer | Uint8Array | string | ReadableStream | Blob | null,
): Promise<Uint8Array> {
  let body: Uint8Array;
  if (typeof value === "string") body = new TextEncoder().encode(value);
  else if (value instanceof Uint8Array) body = value;
  else if (value instanceof ArrayBuffer) body = new Uint8Array(value);
  else if (value instanceof Blob) body = new Uint8Array(await value.arrayBuffer());
  else if (value) body = new Uint8Array(await new Response(value).arrayBuffer());
  else body = new Uint8Array();
  return body;
}
type ObjectInfo = { key: string; size: number; etag: string };
export class FakeR2 {
  objects = new Map<
    string,
    {
      body: Uint8Array;
      etag: string;
      customMetadata: Record<string, string> | undefined;
      httpMetadata: R2HTTPMetadata | undefined;
    }
  >();
  async put(
    key: string,
    value: ArrayBuffer | Uint8Array | string | ReadableStream | Blob | null,
    options?: R2PutOptions,
  ): Promise<ObjectInfo | null> {
    const body = await readObjectBytes(value);
    if (!this.canWrite(key, options)) return null;
    const etag = crypto.randomUUID();
    this.objects.set(key, {
      body,
      etag,
      customMetadata: options?.customMetadata,
      httpMetadata: options?.httpMetadata as R2HTTPMetadata | undefined,
    });
    return { key, etag, size: body.byteLength };
  }
  private canWrite(key: string, options?: R2PutOptions): boolean {
    const condition = options?.onlyIf;
    const prior = this.objects.get(key);
    if (condition && !(condition instanceof Headers)) {
      if (condition.etagMatches && condition.etagMatches !== prior?.etag) return false;
      if (
        prior &&
        (condition.etagDoesNotMatch === "*" || condition.etagDoesNotMatch === prior.etag)
      ) {
        return false;
      }
    }
    return true;
  }
  async get(key: string): Promise<R2ObjectBody | null> {
    const objectRecord = this.objects.get(key);
    if (!objectRecord) return null;
    return {
      key,
      size: objectRecord.body.byteLength,
      etag: objectRecord.etag,
      customMetadata: objectRecord.customMetadata,
      httpMetadata: objectRecord.httpMetadata,
      body: new Response(objectRecord.body as unknown as BodyInit).body,
      arrayBuffer: async () =>
        objectRecord.body.buffer.slice(
          objectRecord.body.byteOffset,
          objectRecord.body.byteOffset + objectRecord.body.byteLength,
        ),
      text: async () => new TextDecoder().decode(objectRecord.body),
      writeHttpMetadata: (headers: Headers) => {
        if (objectRecord.httpMetadata?.contentType) {
          headers.set("content-type", objectRecord.httpMetadata.contentType);
        }
      },
    } as unknown as R2ObjectBody;
  }
  async head(key: string): Promise<
    | (ObjectInfo & {
        customMetadata: Record<string, string> | undefined;
        httpMetadata: R2HTTPMetadata | undefined;
      })
    | null
  > {
    const objectRecord = this.objects.get(key);
    return objectRecord
      ? {
          key,
          size: objectRecord.body.byteLength,
          etag: objectRecord.etag,
          customMetadata: objectRecord.customMetadata,
          httpMetadata: objectRecord.httpMetadata,
        }
      : null;
  }
  async delete(keys: string | string[]): Promise<void> {
    for (const itemKey of Array.isArray(keys) ? keys : [keys]) this.objects.delete(itemKey);
  }
  async list(options?: R2ListOptions): Promise<{
    objects: { key: string; size: number }[];
    truncated: boolean;
    delimitedPrefixes: string[];
  }> {
    const prefix = options?.prefix ?? "";
    const objects = [...this.objects.entries()]
      .filter(([k]) => k.startsWith(prefix))
      .map(([key, o]) => ({ key, size: o.body.byteLength }));
    return { objects, truncated: false, delimitedPrefixes: [] };
  }
}

export function makeEnv(overrides: Overrides = {}): {
  env: Bindings;
  sent: SentEmail[];
  hits: unknown[];
  r2: FakeR2;
} {
  const sent: SentEmail[] = [];
  const hits: unknown[] = [];
  const r2 = new FakeR2();
  const env = {
    DB: overrides.DB ?? createTestPool(),
    SITES: r2 as unknown as R2Bucket,
    ASSETS: { fetch: async () => new Response("asset", { status: 404 }) } as unknown as Fetcher,
    EMAIL: {
      send: async (message: {
        to: string | string[];
        subject: string;
        text?: string;
        html?: string;
      }) =>
        void sent.push({
          to: String(message.to),
          subject: message.subject,
          text: message.text ?? "",
          html: message.html,
        }),
    } as unknown as SendEmail,
    HITS: {
      writeDataPoint: (p: unknown) => void hits.push(p),
    } as unknown as AnalyticsEngineDataset,
    BASE_DOMAIN: "agenticpages.test",
    PUBLIC_URL: "https://agenticpages.test",
    APP_URL: "https://app.agenticpages.test",
    SAAS_CNAME_TARGET: "edge.agenticpages.test",
    SAAS_MODE: "simulate",
    EMAIL_FROM: "no-reply@mail.agenticpages.test",
    EMAIL_DELIVERY: "binding",
    EMAIL_MONTHLY_CAP: "2500",
    ADMIN_EMAILS: "admin@example.com",
    TOKEN_ENCRYPTION_KEY: toBase64Url(crypto.getRandomValues(new Uint8Array(32))),
    SERVICE_ACCOUNT_API_TOKEN: "service-token-for-tests",
    ...overrides,
  } as Bindings;
  return { env, sent, hits, r2 };
}
