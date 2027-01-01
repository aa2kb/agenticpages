import { sql } from "drizzle-orm";
import { z } from "zod";

import type { Site } from "../../db/schema";
import { observations } from "../../db/schema";
import type { Db } from "../helpers/db";
import { sha256Hex } from "../helpers/hash";
import { isWithinLimit } from "../helpers/is-within-limit";
import { limits, rateLimit } from "../helpers/ratelimit";
import { readJson } from "../helpers/read-json";
import type { Bindings } from "../types";
import { decide, viewerProof } from "./access";
import { dimensions } from "./dimensions";
import { policy } from "./policy";

const ids = z.object({
  view: z.uuid(),
  session: z.uuid(),
  browser: z.uuid(),
  version: z.number().int(),
});
const body = z.discriminatedUnion("kind", [
  ids
    .extend({
      kind: z.literal("view"),
      file: z
        .string()
        .regex(/^fl_[a-z0-9]{16}$/)
        .optional(),
      viewport: z.enum(["Small", "Medium", "Large"]),
      source: z.enum(["Direct", "Embedded", "Internal", "Search", "Referral"]),
    })
    .strict(),
  ids
    .extend({
      kind: z.literal("click"),
      id: z.uuid(),
      target: z.string().regex(/^(Link|Button) #[1-9]\d{0,4}$/),
    })
    .strict(),
]);

const DAY = 86_400_000;
const MINUTE = 60_000;
type Measurement = {
  db: Db;
  site: Site;
  frame?: { em: string | null; challenge?: string | undefined } | undefined;
};
type Payload = z.infer<typeof body>;
const end = (status: number): Response =>
  new Response(null, { status, headers: { "cache-control": "no-store" } });

function checkRequest(req: Request): Response | null {
  if (
    req.method !== "POST" ||
    req.headers.get("origin") !== new URL(req.url).origin ||
    req.headers.get("content-type") !== "application/json"
  ) {
    return end(403);
  }
  if (!(
    Number(req.headers.get("content-length")) > 0 &&
    Number(req.headers.get("content-length")) <= 1024
  )) {
    return end(413);
  }

  return null;
}
async function trackingIds(
  scope: string,
  event: Payload,
): Promise<{ browserId: string; session: string; viewId: string }> {
  const [browserHash, sessionHash] = await Promise.all([
    sha256Hex(scope),
    sha256Hex(`${scope}|${event.session}`),
  ]);
  const browserId = browserHash.slice(0, 24);
  const session = sessionHash.slice(0, 24);
  const viewId = await sha256Hex(`${session}|${event.view}`);
  return { browserId, session, viewId };
}
async function storeObservation(
  req: Request,
  env: Bindings,
  { db, site, frame, event, workspaceId }: Measurement & { event: Payload; workspaceId: string },
): Promise<Response> {
  const proof =
    site.accessLevel === "public" ? null : (frame ?? (await viewerProof(env, req, site)));
  const email = proof?.em ?? null;
  const scope = [site.workspaceId, site.id, email, event.browser].join("|");

  const { browserId, session, viewId } = await trackingIds(scope, event);
  if (event.kind === "view") {
    if (
      event.file &&
      !(await env.DB.query(
        "SELECT 1 FROM files f JOIN versions v ON v.id=f.version_id WHERE f.id=$1 AND v.site_id=$2 AND v.version=$3",
        [event.file, site.id, event.version],
      ).then((found) => found.rows.length > 0))
    ) {
      return end(400);
    }
    await db
      .insert(observations)
      .values({
        id: viewId,
        fileId: event.file,
        viewId,
        challenge: proof?.challenge,
        kind: "view",
        at: Date.now(),
        siteId: site.id,
        workspaceId,
        version: event.version,
        session,
        browserId,
        reader: email,
        known: email ? 1 : 0,
        ...dimensions(req),
        viewport: event.viewport,
        source: event.source,
      })
      .onConflictDoNothing();
  } else {
    const id = await sha256Hex(`${viewId}|${event.id}`);
    await db.execute(sql`INSERT INTO observations
      (id,workspace_id,site_id,version,kind,at,view_id,session,browser_id,reader,known,target,file_id,device,browser,platform,country,region,city,language,viewport,source)
      SELECT ${id},workspace_id,site_id,version,'click',${Date.now()},id,session,browser_id,reader,known,${event.target},file_id,device,browser,platform,country,region,city,language,viewport,source
      FROM observations WHERE id=${viewId} AND kind='view' AND site_id=${site.id} AND version=${event.version} AND at>=${Date.now() - DAY} ON CONFLICT DO NOTHING`);
  }
  return end(204);
}

async function limited(req: Request, env: Bindings, { db, site }: Measurement): Promise<boolean> {
  const ip = req.headers.get("cf-connecting-ip") ?? "unknown";
  const key = await sha256Hex(
    [env.TOKEN_ENCRYPTION_KEY, site.id, Math.floor(Date.now() / MINUTE), ip].join("|"),
  );

  return !(await isWithinLimit(rateLimit(db, `measure:${key}`, limits.measure)));
}
// An isolated frame has already passed sourceAccess, including current site membership.
/** Record permitted visit measurements and return the tracker response. */
export async function collect(
  req: Request,
  env: Bindings,

  { db, site, frame }: Measurement,
): Promise<Response> {
  const problem = checkRequest(req);
  if (problem) return problem;
  const result = body.safeParse(await readJson(req));
  if (!result.success || result.data.version !== site.activeVersion) return end(400);

  if (!site.workspaceId || site.sandbox) return end(403);
  const settings = await policy(db, site, req);
  if (!settings.detail) return end(403);
  if (!frame && (await decide(env, db, { request: req, site })) !== "allow") return end(403);

  if (await limited(req, env, { db, site, frame })) return end(429);

  return storeObservation(req, env, {
    db,
    site,
    frame,
    event: result.data,
    workspaceId: site.workspaceId,
  });
}
export { challenge } from "./challenge";
export { dimensions } from "./dimensions";
export { policy } from "./policy";
export { privateRequest } from "./private-request";
export { tracker } from "./tracker";
export { verified } from "./verified";
