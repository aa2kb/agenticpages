import type { Bindings } from "../../lib/types";
/** Test bindings: isolated PostgreSQL (real migrations), a Map-backed R2, a recording email sender. */
import { createTestPool } from "./postgres";

export type SentEmail = { to: string; subject: string; text: string; html?: string | undefined };

/** Bindings to replace. `undefined` takes one away. */
export type Overrides = { [K in keyof Bindings]?: Bindings[K] | undefined };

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
  ) {
    let body: Uint8Array;
    if (typeof value === "string") body = new TextEncoder().encode(value);
    else if (value instanceof Uint8Array) body = value;
    else if (value instanceof ArrayBuffer) body = new Uint8Array(value);
    else if (value instanceof Blob) body = new Uint8Array(await value.arrayBuffer());
    else if (value) body = new Uint8Array(await new Response(value).arrayBuffer());
    else body = new Uint8Array();
    const condition = options?.onlyIf;
    const prior = this.objects.get(key);
    if (condition && !(condition instanceof Headers)) {
      if (condition.etagMatches && condition.etagMatches !== prior?.etag) return null;
      if (
        prior &&
        (condition.etagDoesNotMatch === "*" || condition.etagDoesNotMatch === prior.etag)
      ) {
        return null;
      }
    }
    const etag = crypto.randomUUID();
    this.objects.set(key, {
      body,
      etag,
      customMetadata: options?.customMetadata,
      httpMetadata: options?.httpMetadata as R2HTTPMetadata | undefined,
    });
    return { key, etag, size: body.byteLength } as R2Object;
  }
  async get(key: string) {
    const o = this.objects.get(key);
    if (!o) return null;
    return {
      key,
      size: o.body.byteLength,
      etag: o.etag,
      customMetadata: o.customMetadata,
      httpMetadata: o.httpMetadata,
      body: new Response(o.body as unknown as BodyInit).body,
      arrayBuffer: async () =>
        o.body.buffer.slice(o.body.byteOffset, o.body.byteOffset + o.body.byteLength),
      text: async () => new TextDecoder().decode(o.body),
      writeHttpMetadata: (h: Headers) => {
        if (o.httpMetadata?.contentType) h.set("content-type", o.httpMetadata.contentType);
      },
    } as unknown as R2ObjectBody;
  }
  async head(key: string) {
    const o = this.objects.get(key);
    return o
      ? ({
          key,
          size: o.body.byteLength,
          etag: o.etag,
          customMetadata: o.customMetadata,
          httpMetadata: o.httpMetadata,
        } as R2Object)
      : null;
  }
  async delete(keys: string | string[]) {
    for (const k of Array.isArray(keys) ? keys : [keys]) this.objects.delete(k);
  }
  async list(options?: R2ListOptions) {
    const prefix = options?.prefix ?? "";
    const objects = [...this.objects.entries()]
      .filter(([k]) => k.startsWith(prefix))
      .map(([key, o]) => ({ key, size: o.body.byteLength }) as R2Object);
    return { objects, truncated: false, delimitedPrefixes: [] } as unknown as R2Objects;
  }
}

export function makeEnv(overrides: Overrides = {}) {
  const sent: SentEmail[] = [];
  const hits: unknown[] = [];
  const r2 = new FakeR2();
  const env = {
    DB: createTestPool(),
    SITES: r2 as unknown as R2Bucket,
    ASSETS: { fetch: async () => new Response("asset", { status: 404 }) } as unknown as Fetcher,
    EMAIL: {
      send: async (m: { to: string | string[]; subject: string; text?: string; html?: string }) =>
        void sent.push({ to: String(m.to), subject: m.subject, text: m.text ?? "", html: m.html }),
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
    TOKEN_ENCRYPTION_KEY: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString(
      "base64url",
    ),
    SERVICE_ACCOUNT_API_TOKEN: "service-token-for-tests",
    ...overrides,
  } as Bindings;
  return { env, sent, hits, r2 };
}
