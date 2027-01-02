import type { Site } from "../../db/schema";
import { faviconSvg } from "../brand/brand";
import { signToken } from "../helpers/hash";
import { randomSecret } from "../helpers/ids";
import type { ViewerShellClaims } from "../helpers/token-claims";
import { COMMENT_ID, THREAD_PARAMETER } from "../services/thread-url";
import type { Bindings } from "../types";

// Embed our tab icon without fetching anything from the page owner's files.

const MINUTE = 60_000;
const PROOF_MINUTES = 30;
const PROOF_LIFETIME = PROOF_MINUTES * MINUTE;
const NONCE_BYTES = 20;
const icon = `data:image/svg+xml,${encodeURIComponent(faviconSvg())}`;

/** Browser code: `search()` is the address's query without the thread a link names, `thread` is that thread. */
const threadScript = `
const search=()=>{
  const rest=location.search.slice(1).split('&').filter(part=>!/^${THREAD_PARAMETER}(=|$)/.test(part)).join('&');
  return rest&&'?'+rest;
};
const thread=new URLSearchParams(location.search).get('${THREAD_PARAMETER}');`;

/** A host may embed exactly one trusted viewer. Site HTML is never served from this origin. */
export async function viewerShell(request: Request, env: Bindings, site: Site): Promise<Response> {
  const url = new URL(request.url);
  if (!env.TOKEN_ENCRYPTION_KEY || url.protocol !== "https:") {
    return new Response(null, { status: 503 });
  }
  const app = new URL(env.APP_URL).origin;
  const nonce = randomSecret(NONCE_BYTES);
  const proof = await signToken(env.TOKEN_ENCRYPTION_KEY, {
    t: "viewer-shell",
    sid: site.id,
    host: url.hostname,
    ep: site.viewerEpoch,
    exp: Date.now() + PROOF_LIFETIME,
  } satisfies ViewerShellClaims);
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>AgenticPages</title><link rel="icon" href="${icon}"><style nonce="${nonce}">html,body,iframe{border:0;margin:0;width:100%;height:100%;display:block}</style></head>
<body><iframe allow="fullscreen; clipboard-write" title="AgenticPages"></iframe><script nonce="${nonce}">
const viewer=document.querySelector('iframe'), app=${JSON.stringify(app)};
const prefix=${JSON.stringify(env.WORKSPACE_VIEWER === "1" ? `/${site.subdomain}` : "")};
${threadScript}
const path=()=>(location.pathname.slice(prefix.length)||'/')+search()+location.hash;
const entry=new URLSearchParams({proof:'${proof}',path:path()});
if(${COMMENT_ID}.test(thread))entry.set('thread',thread);
viewer.src=app+'/viewer/${encodeURIComponent(site.subdomain)}#'+entry;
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

export { usesSource } from "./uses-source";
export { viewerParent } from "./viewer-parent";
