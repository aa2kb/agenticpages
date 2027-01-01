import { files, siteShares, sites, versions, domains } from "../../db/schema";
import { handleRequest } from "../../lib/handle";
import { sha256Hex } from "../../lib/helpers/hash";
/** Test helpers for the serving tests: seed a site with files, and call the user-host handler. */
import { newId } from "../../lib/helpers/ids";
import { contentTypeFor } from "../../lib/helpers/mime";
import { FakeR2 } from "./env";
import { makeHarness } from "./helpers";
import type { Harness } from "./helpers";

/** FakeR2 with byte ranges, like the real bucket. */
export class RangeR2 extends FakeR2 {
  override async get(key: string, options?: R2GetOptions) {
    const full = (await super.get(key)) as unknown as { body: ReadableStream; size: number } | null;
    const range = options?.range as { offset: number; length: number } | undefined;
    if (!full || !range) return full as unknown as R2ObjectBody | null;
    const o = this.objects.get(key)!;
    const slice = o.body.slice(range.offset, range.offset + range.length);
    return {
      ...full,
      size: o.body.byteLength,
      body: new Response(slice).body,
    } as unknown as R2ObjectBody;
  }
}

export function makeServeHarness(overrides: Parameters<typeof makeHarness>[0] = {}) {
  const r2 = new RangeR2();
  const h = makeHarness({ SITES: r2 as unknown as R2Bucket, ...overrides });
  return Object.assign(h, { rangeR2: r2 });
}
export type ServeHarness = ReturnType<typeof makeServeHarness>;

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

export async function seedSite(h: ServeHarness | Harness, opt: SeedOptions = {}) {
  const { user } = await h.user(opt.ownerEmail);
  const siteId = newId("st");
  const subdomain = opt.subdomain ?? "acme";
  const [site] = await h.db
    .insert(sites)
    .values({
      id: siteId,
      ownerId: user.id,
      name: "Demo site",
      subdomain,
      status: opt.status ?? "active",
      accessLevel: opt.access ?? "public",
      activeVersion: opt.noVersion ? null : 1,
      analyticsEnabled: opt.analytics ?? false,
      headEnabled: Boolean(opt.head),
      bodyEnabled: Boolean(opt.body),
      headContent: opt.head ?? "",
      bodyContent: opt.body ?? "",
      sandbox: opt.sandbox ?? false,
    })
    .returning();
  if (!opt.noVersion) {
    const versionId = newId("vr");
    const entries = Object.entries(
      opt.files ?? { "index.html": "<html><head></head><body>hello</body></html>" },
    );
    await h.db.insert(versions).values({
      id: versionId,
      siteId,
      version: 1,
      defaultPage:
        opt.defaultPage === undefined
          ? entries.some(([p]) => p === "index.html")
            ? "index.html"
            : null
          : opt.defaultPage,
      fileCount: entries.length,
      totalSize: 0,
      createdBy: user.id,
    });
    for (const [path, content] of entries) {
      const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
      const hash = await sha256Hex(bytes);
      await (h.env.SITES as unknown as FakeR2).put(`s/${siteId}/${hash}`, bytes);
      await h.db.insert(files).values({
        id: newId("fl"),
        versionId,
        path,
        hash,
        size: bytes.byteLength,
        contentType: contentTypeFor(path),
      });
    }
  }
  for (const email of opt.shares ?? []) {
    await h.db.insert(siteShares).values({ id: newId("sh"), siteId, email: email.toLowerCase() });
  }
  return { site: site!, owner: user };
}

export async function addDomain(
  h: ServeHarness | Harness,
  siteId: string,
  hostname: string,
  o: {
    sslStatus?: "active" | "pending";
    dnsStatus?: "active" | "pending";
    approvalStatus?: "approved" | "pending_approval";
    deletedByUser?: boolean;
  } = {},
) {
  const parts = hostname.split(".");
  await h.db.insert(domains).values({
    id: newId("dm"),
    siteId,
    subdomain: parts[0]!,
    domain: parts.slice(1).join("."),
    hostname,
    type: "custom",
    sslStatus: o.sslStatus ?? "active",
    dnsStatus: o.dnsStatus ?? "active",
    approvalStatus: o.approvalStatus ?? "approved",
    deletedByUser: o.deletedByUser ?? false,
  });
}

export type Fetched = { status: number; headers: Headers; text: string; res: Response };

/** A request to a user host, through the same entry point the Worker uses. */
export async function fetchHost(
  h: ServeHarness | Harness,
  host: string,
  path = "/",
  init: RequestInit & { https?: boolean } = {},
): Promise<Fetched> {
  const { https = true, ...rest } = init;
  const waits: Promise<unknown>[] = [];
  const ctx = {
    waitUntil: (p: Promise<unknown>) => void waits.push(p),
    passThroughOnException() {},
    props: {},
  };
  const res = await handleRequest(
    new Request(`${https ? "https" : "http"}://${host}${path}`, rest),
    h.env,
    ctx,
  );
  if (!res) throw new Error(`handleRequest returned null for ${host}${path}`);
  const text = rest.method === "HEAD" ? "" : await res.text();
  await Promise.all(waits);
  return { status: res.status, headers: res.headers, text, res };
}
