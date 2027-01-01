import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";

import { observations, workspaces } from "../../db/schema";
import type { Site } from "../../db/schema";
import type { Db } from "../helpers/db";
import { sha256Hex } from "../helpers/hash";
import { isWithinLimit } from "../helpers/is-within-limit";
import { limits, rateLimit } from "../helpers/ratelimit";
import { readJson } from "../helpers/read-json";
import type { Bindings } from "../types";
import { decide, viewerProof } from "./access";

/** Honor browser privacy signals before recording visits. */
export function privateRequest(req: Request): boolean {
  return req.headers.get("sec-gpc") === "1" || req.headers.get("dnt") === "1";
}

/** Resolve the site and workspace measurement settings for this request. */
export async function policy(db: Db, site: Site, req: Request) {
  if (!site.analyticsEnabled || privateRequest(req)) return { enabled: false, detail: false };
  if (!site.workspaceId) return { enabled: true, detail: false };
  const [ws] = await db
    .select({ enabled: workspaces.analyticsEnabled, detail: workspaces.detailedAnalytics })
    .from(workspaces)
    .where(eq(workspaces.id, site.workspaceId));
  return { enabled: ws?.enabled === true, detail: ws?.enabled === true && ws.detail };
}

/** Collect device, browser, language and location labels for a visit. */
export function dimensions(req: Request) {
  const ua = req.headers.get("user-agent") || "";
  const tablet = /iPad|Tablet|Macintosh.*Mobile|Android(?!.*Mobile)/i.test(ua);
  const mobile = /Mobi|iPhone|iPod|Windows Phone/i.test(ua);
  const desktop = /Windows|Macintosh|X11|Linux|CrOS/i.test(ua);
  const match = /(Edg(?:A|iOS)?|OPR|Firefox|FxiOS|Chrome|CriOS|Version)\/(\d{1,3})/;
  const found = /(?:Edg(?:A|iOS)?|OPR)\//.test(ua)
    ? /(Edg(?:A|iOS)?|OPR)\/(\d{1,3})/.exec(ua)
    : match.exec(ua);
  const names: Record<string, string> = {
    Edg: "Edge",
    EdgA: "Edge",
    EdgiOS: "Edge",
    OPR: "Opera",
    FxiOS: "Firefox",
    CriOS: "Chrome",
    Version: "Safari",
  };
  const cf = (req as Request & { cf?: { country?: string; region?: string; city?: string } }).cf;
  return {
    device: tablet ? "Tablet" : mobile ? "Mobile" : desktop ? "Desktop" : "Unknown",
    browser: found ? `${names[found[1]!] || found[1]} ${found[2]}` : "Other",
    platform: /iPhone|iPad|iPod|Macintosh.*Mobile/i.test(ua)
      ? "iOS"
      : /Android/.test(ua)
        ? "Android"
        : /Windows/.test(ua)
          ? "Windows"
          : /Macintosh/.test(ua)
            ? "macOS"
            : /Linux/.test(ua)
              ? "Linux"
              : "Other",
    country: cf?.country ?? null,
    region: cf?.region ?? null,
    city: cf?.city ?? null,
    language:
      req.headers
        .get("accept-language")
        ?.match(/^[a-z]{2,3}\b/i)?.[0]
        ?.toLowerCase() ?? null,
  };
}

// The script never reads text, form values, names, URLs or element attributes into the payload.
export const tracker = String.raw`(()=>{
if(navigator.globalPrivacyControl || navigator.doNotTrack==="1" || !crypto.randomUUID)return;
const file=document.currentScript.dataset.file,id=()=>crypto.randomUUID(), view=id(), version=Number(document.currentScript.dataset.version);
let started,session=id(),browser=id(),ready;
function send(data){
 const payload=JSON.stringify({...data,view,session,browser,version});
 const post=()=>fetch(location.origin+'/__ap/measure',{method:'POST',headers:{'Content-Type':'application/json'},body:payload,keepalive:true,referrerPolicy:'no-referrer'});
 return post().catch(post).then(r=>r.ok,()=>false);
}
function begin(){
 if(started||document.visibilityState!=='visible'||document.prerendering)return;
 started=true;
 try{
 const now=Date.now(),old=JSON.parse(localStorage.getItem('ap.measure')||'{}');
 if(now-old.created<2592000000 && old.browser){browser=old.browser;if(now-old.last<1800000&&old.session)session=old.session}
 localStorage.setItem('ap.measure',JSON.stringify({browser,session,last:now,created:browser===old.browser?old.created:now}));
 }catch{}
 let source=window.top!==window?'Embedded':'Direct';
 try{const host=new URL(document.referrer).hostname;source=window.top!==window?'Embedded':host===location.hostname?'Internal':/^(www\.)?(google|bing|duckduckgo)\./.test(host)?'Search':'Referral'}catch{}
 ready=send({kind:'view',file,viewport:innerWidth<640?'Small':innerWidth<1024?'Medium':'Large',source});
}
document.addEventListener('visibilitychange',begin);
document.addEventListener('prerenderingchange',begin);
begin();
document.addEventListener('click',e=>{
 if(!started||!e.isTrusted||document.visibilityState!=='visible')return;
 const selector='a[href],button,[role="button"],input[type="button"],input[type="submit"]';
 const el=e.target.closest?.(selector);
 if(!el)return;
 const pos=Array.prototype.indexOf.call(document.querySelectorAll(selector),el)+1;
 if(!pos)return;
 try{
 const old=JSON.parse(localStorage.getItem('ap.measure')||'{}');
 if(old.session===session)localStorage.setItem('ap.measure',JSON.stringify({...old,last:Date.now()}));
 }catch{}
 const data={kind:'click',id:id(),target:(el.matches('a')?'Link':'Button')+' #'+pos};
 ready.then(ok=>ok&&send(data));
},true);
})();`;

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

// An isolated frame has already passed sourceAccess, including current site membership.
/** Record permitted visit measurements and return the tracker response. */
export async function collect(
  req: Request,
  env: Bindings,
  db: Db,
  site: Site,
  frame?: { em: string | null; challenge?: string | undefined },
) {
  const end = (status: number) =>
    new Response(null, { status, headers: { "cache-control": "no-store" } });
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
  const result = body.safeParse(await readJson(req));
  if (!result.success || result.data.version !== site.activeVersion) return end(400);
  if (
    !site.workspaceId ||
    site.sandbox ||
    !(await policy(db, site, req)).detail ||
    (!frame && (await decide(env, db, req, site)) !== "allow")
  ) {
    return end(403);
  }
  const ip = req.headers.get("cf-connecting-ip") || "unknown";
  const key = await sha256Hex(
    [env.TOKEN_ENCRYPTION_KEY, site.id, Math.floor(Date.now() / 60_000), ip].join("|"),
  );
  if (!(await isWithinLimit(rateLimit(db, `measure:${key}`, limits.measure)))) return end(429);
  const event = result.data;
  const proof =
    site.accessLevel === "public" ? null : (frame ?? (await viewerProof(env, req, site)));
  const email = proof?.em ?? null;
  const scope = [site.workspaceId, site.id, email, event.browser].join("|");
  const browserId = (await sha256Hex(scope)).slice(0, 24);
  const session = (await sha256Hex(`${scope}|${event.session}`)).slice(0, 24);
  const viewId = await sha256Hex(`${session}|${event.view}`);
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
        workspaceId: site.workspaceId,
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
      FROM observations WHERE id=${viewId} AND kind='view' AND site_id=${site.id} AND version=${event.version} AND at>=${Date.now() - 86_400_000} ON CONFLICT DO NOTHING`);
  }
  return end(204);
}

/** Record the start of a viewer challenge when measurement is enabled. */
export async function challenge(db: Db, site: Site, req: Request, id: string): Promise<void> {
  if (!site.workspaceId || site.accessLevel === "public" || !(await policy(db, site, req)).detail) {
    return;
  }
  await db.insert(observations).values({
    id,
    kind: "auth",
    at: Date.now(),
    workspaceId: site.workspaceId,
    siteId: site.id,
    version: site.activeVersion,
    ...dimensions(req),
  });
}

/** Associate a completed viewer challenge with the verified address. */
export async function verified(db: Db, req: Request, id: string, email: string): Promise<void> {
  if (privateRequest(req)) return;
  await db
    .update(observations)
    .set({ verified: Date.now(), reader: email, known: 1 })
    .where(
      and(
        eq(observations.id, id),
        eq(observations.kind, "auth"),
        sql`EXISTS (SELECT 1 FROM sites s JOIN workspaces w ON w.id=s.workspace_id
    WHERE s.id=observations.site_id AND s.workspace_id=observations.workspace_id AND s.access_level!='public' AND s.analytics_enabled=1 AND w.analytics_enabled=1 AND w.detailed_analytics=1)`,
      ),
    );
}
