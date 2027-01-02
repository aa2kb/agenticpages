import type { Site, User } from "../../db/schema";
import { files, siteShares, sites, versions, domains } from "../../db/schema";
import { handleRequest } from "../../lib/handle";
import { sha256Hex } from "../../lib/helpers/hash";
/** Test helpers for the serving tests: seed a site with files, and call the user-host handler. */
import { newId } from "../../lib/helpers/ids";
import { contentTypeFor } from "../../lib/helpers/mime";
import { FakeR2 } from "./env";
import { makeHarness } from "./harness";
import type { Harness } from "./harness";
import { required } from "./required";

/** FakeR2 with byte ranges, like the real bucket. */
export class RangeR2 extends FakeR2 {
  override async get(key: string, options?: R2GetOptions): Promise<R2ObjectBody | null> {
    const full = await super.get(key);
    const range = options?.range as { offset: number; length: number } | undefined;
    if (!full || !range) return full;
    const record = required(this.objects.get(key));
    const slice = record.body.slice(range.offset, range.offset + range.length);
    return {
      ...full,
      size: record.body.byteLength,
      body: new Response(slice).body,
    } as unknown as R2ObjectBody;
  }
}

export function makeServeHarness(overrides: Parameters<typeof makeHarness>[0] = {}): ServeHarness {
  const r2 = new RangeR2();
  const harness = makeHarness({ SITES: r2 as unknown as R2Bucket, ...overrides });
  return Object.assign(harness, { rangeR2: r2 });
}
export type ServeHarness = Harness & { rangeR2: RangeR2 };

export type SeedOptions = {
  subdomain?: string;
  access?: "public" | "gated" | "private";
  files?: Record<string, string | Uint8Array<ArrayBuffer>>;
  defaultPage?: string | null;
  ownerEmail?: string;
  noVersion?: boolean;
  head?: string;
  body?: string;
  sandbox?: boolean;
  analytics?: boolean;
  shares?: string[];
  status?: "active" | "deleted";
};

async function seedVersion(
  harness: Harness,
  opt: SeedOptions,
  { ownerId, siteId }: { ownerId: string; siteId: string },
): Promise<void> {
  const versionId = newId("vr");
  const entries = Object.entries(
    opt.files ?? { "index.html": "<html><head></head><body>hello</body></html>" },
  );
  const fallback = entries.some(([path]) => path === "index.html") ? "index.html" : null;
  await harness.db.insert(versions).values({
    id: versionId,
    siteId,
    version: 1,
    defaultPage: opt.defaultPage === undefined ? fallback : opt.defaultPage,
    fileCount: entries.length,
    totalSize: 0,
    createdBy: ownerId,
  });
  for (const [path, content] of entries) {
    const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
    const hash = await sha256Hex(bytes);
    await (harness.env.SITES as unknown as FakeR2).put(`s/${siteId}/${hash}`, bytes);
    await harness.db.insert(files).values({
      id: newId("fl"),
      versionId,
      path,
      hash,
      size: bytes.byteLength,
      contentType: contentTypeFor(path),
    });
  }
}
function injectedContent(
  opt: SeedOptions,
): Pick<Site, "headEnabled" | "bodyEnabled" | "headContent" | "bodyContent"> {
  return {
    headEnabled: Boolean(opt.head),
    bodyEnabled: Boolean(opt.body),
    headContent: opt.head ?? "",
    bodyContent: opt.body ?? "",
  };
}
export async function seedSite(
  harness: ServeHarness | Harness,
  opt: SeedOptions = {},
): Promise<{ site: Site; owner: User }> {
  const { user } = await harness.user(opt.ownerEmail);
  const siteId = newId("st");
  const subdomain = opt.subdomain ?? "acme";
  const [site] = await harness.db
    .insert(sites)
    .values({
      id: siteId,
      ownerId: user.id,
      name: "Demo site",
      subdomain,
      status: opt.status ?? "active",
      accessLevel: opt.access ?? "public",
      activeVersion: opt.noVersion ? null : 1,
      analyticsEnabled: Boolean(opt.analytics),
      ...injectedContent(opt),
      sandbox: Boolean(opt.sandbox),
    })
    .returning();
  if (!opt.noVersion) {
    await seedVersion(harness, opt, { ownerId: user.id, siteId });
  }
  for (const email of opt.shares ?? []) {
    await harness.db
      .insert(siteShares)
      .values({ id: newId("sh"), siteId, email: email.toLowerCase() });
  }
  return { site: required(site), owner: user };
}

export async function addDomain(
  harness: ServeHarness | Harness,
  siteId: string,
  settings: {
    hostname: string;
    sslStatus?: "active" | "pending";
    dnsStatus?: "active" | "pending";
    approvalStatus?: "approved" | "pending_approval";
    deletedByUser?: boolean;
  },
): Promise<void> {
  const { hostname } = settings;
  const parts = hostname.split(".");
  await harness.db.insert(domains).values({
    id: newId("dm"),
    siteId,
    subdomain: required(parts[0]),
    domain: parts.slice(1).join("."),
    hostname,
    type: "custom",
    sslStatus: settings.sslStatus ?? "active",
    dnsStatus: settings.dnsStatus ?? "active",
    approvalStatus: settings.approvalStatus ?? "approved",
    deletedByUser: settings.deletedByUser ?? false,
  });
}

export type Fetched = {
  status: number;
  headers: Headers;
  text: string;
  bytes: Uint8Array;
  res: Response;
};

/** A request to a user host, through the same entry point the Worker uses. */
export async function fetchHost(
  harness: ServeHarness | Harness,
  host: string,
  init: RequestInit & { path?: string; https?: boolean } = {},
): Promise<Fetched> {
  const { path = "/", https = true, ...rest } = init;
  const waits: Promise<unknown>[] = [];
  const ctx = {
    waitUntil: (p: Promise<unknown>) => void waits.push(p),
    passThroughOnException() {},
    props: {},
  };
  const res = await handleRequest(
    new Request(`${https ? "https" : "http"}://${host}${path}`, rest),
    harness.env,
    ctx,
  );
  if (!res) throw new Error(`handleRequest returned null for ${host}${path}`);
  const bytes = rest.method === "HEAD" ? new Uint8Array() : new Uint8Array(await res.arrayBuffer());
  await Promise.all(waits);
  const text = new TextDecoder().decode(bytes);
  return { status: res.status, headers: res.headers, text, bytes, res };
}
