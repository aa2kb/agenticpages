import type { Site } from "../../db/schema";
import { faviconSvg } from "../brand/brand";
import { signToken, verifyToken } from "../helpers/hash";
import { randomSecret } from "../helpers/ids";
import { viewerShellClaims } from "../helpers/token-claims";
import type { ViewerShellClaims } from "../helpers/token-claims";
import type { Bindings } from "../types";

/** Check whether the site uses a separate origin for its files. */
export function usesSource(
  env: Pick<Bindings, "SOURCE_SITES" | "WORKSPACE_VIEWER">,
  label: string,
): boolean {
  return env.WORKSPACE_VIEWER === "1" || Boolean(env.SOURCE_SITES?.split(",").includes(label));
}

// Embed our tab icon without fetching anything from the page owner's files.
const icon = `data:image/svg+xml,${encodeURIComponent(faviconSvg())}`;

/** A host may embed exactly one trusted viewer. Site HTML is never served from this origin. */
export async function viewerShell(request: Request, env: Bindings, site: Site): Promise<Response> {
  const url = new URL(request.url);
  if (!env.TOKEN_ENCRYPTION_KEY || url.protocol !== "https:") {
    return new Response(null, { status: 503 });
  }
  const app = new URL(env.APP_URL).origin;
  const nonce = randomSecret(20);
  const proof = await signToken(env.TOKEN_ENCRYPTION_KEY, {
    t: "viewer-shell",
    sid: site.id,
    host: url.hostname,
    ep: site.viewerEpoch,
    exp: Date.now() + 30 * 60_000,
  } satisfies ViewerShellClaims);
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>AgenticPages</title><link rel="icon" href="${icon}"><style nonce="${nonce}">html,body,iframe{border:0;margin:0;width:100%;height:100%;display:block}</style></head>
<body><iframe allow="fullscreen; clipboard-write" title="AgenticPages"></iframe><script nonce="${nonce}">
const viewer=document.querySelector('iframe'), app=${JSON.stringify(app)};
const prefix=${JSON.stringify(env.WORKSPACE_VIEWER === "1" ? `/${site.subdomain}` : "")};
const path=()=>(location.pathname.slice(prefix.length)||'/')+location.search+location.hash;
viewer.src=app+'/viewer/${encodeURIComponent(site.subdomain)}#'+new URLSearchParams({proof:'${proof}',path:path()});
addEventListener('message',e=>{
  if(e.source!==viewer.contentWindow||e.origin!==app||!['ap:location','ap:viewer-location'].includes(e.data?.type))return;
  const p=e.data.path;
  if(typeof p!=='string'||!p.startsWith('/')||p.startsWith('//')||new URL(p,location.href).origin!==location.origin)return;
  const safe=new URL(p,location.href);
  if(safe.pathname.startsWith('//')||safe.pathname.startsWith('/__ap/'))return;
  const next=prefix+(prefix&&safe.pathname==='/'?'':safe.pathname)+safe.search+safe.hash;
  if(p!==path())history.replaceState(null,'',next);
  if(typeof e.data.title==='string')document.title=e.data.title;
});
</script></body></html>`;
  return new Response(request.method === "HEAD" ? null : html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "private, no-store",
      "referrer-policy": "origin",
      "x-content-type-options": "nosniff",
      "content-security-policy": `default-src 'none'; img-src data:; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; frame-src ${app}; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'`,
    },
  });
}

/** Verify the viewer proof and resolve its trusted parent origin. */
export async function viewerParent(
  env: Bindings,
  site: Site,
  proof: string,
): Promise<string | null> {
  if (!env.TOKEN_ENCRYPTION_KEY) return null;
  const shell = await verifyToken(env.TOKEN_ENCRYPTION_KEY, proof, viewerShellClaims);
  return shell?.t === "viewer-shell" && shell.sid === site.id && shell.ep === site.viewerEpoch
    ? shell.host
    : null;
}
