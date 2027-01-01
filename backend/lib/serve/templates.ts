/**
 * Server-rendered pages for user hosts: errors, the empty-site page, the viewer gate and the PowerPoint wrapper.
 * Inline CSS and inline SVG only, no external requests. Light and dark follow the visitor's system setting.
 */

import { BRAND_ACCENT, BRAND_INK, MARK, markBody } from "../brand/brand";

/** Escape text for use in the hosted page templates. */
export const escapeHtml = (text: string): string =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

const LOGO = `<svg class="logo" viewBox="${MARK.viewBox}" width="36" height="36" role="img" aria-label="AgenticPages" focusable="false">${markBody()}</svg>`;

const CSS = `
:root{color-scheme:light dark;--bg:#fafaf9;--fg:#1c1917;--muted:#57534e;--card:#fff;--line:#e7e5e4;--accent:${BRAND_INK};--accent-fg:#fff}
@media (prefers-color-scheme:dark){:root{--bg:#0c0a09;--fg:#fafaf9;--muted:#a8a29e;--card:#1c1917;--line:#292524;--accent:${BRAND_ACCENT};--accent-fg:${BRAND_INK}}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:var(--bg);color:var(--fg);font:16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{width:100%;max-width:420px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:32px 28px}
.logo{display:block;margin-bottom:18px}
@media (prefers-color-scheme:dark){.logo>rect{fill:#fff}.logo>g>g{fill:${BRAND_INK}}}
h1{font-size:1.35rem;line-height:1.25;margin:0 0 8px}
p{margin:0 0 16px;color:var(--muted)}
label{display:block;font-size:.875rem;font-weight:600;margin-bottom:6px}
input{width:100%;font:inherit;padding:10px 12px;border-radius:8px;border:1px solid var(--line);background:var(--bg);color:var(--fg)}
input:focus-visible,button:focus-visible,a:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
button,.btn{font:inherit;font-weight:600;display:inline-block;margin-top:14px;padding:10px 16px;border-radius:8px;border:0;background:var(--accent);color:var(--accent-fg);cursor:pointer;text-decoration:none}
button[disabled]{opacity:.6;cursor:default}
.link{background:none;color:var(--accent);padding:0;margin-top:12px;font-weight:500;text-decoration:underline}
.status{min-height:1.5em;margin:12px 0 0;font-size:.875rem;color:var(--muted)}
.status.err{color:#dc2626}
.foot{margin:22px 0 0;font-size:.8125rem}
.foot a{color:var(--muted)}
[hidden]{display:none!important}
`;

type PageOptions = { title: string; body: string; nonce?: string; script?: string };

/** Render a standalone page with its optional script and nonce. */
export function pageLayout({ title, body, nonce, script }: PageOptions): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(title)}</title><style${nonce ? ` nonce="${nonce}"` : ""}>${CSS}</style></head>
<body><main>${LOGO}${body}</main>${script ? `<script nonce="${nonce}">${script}</script>` : ""}</body></html>`;
}

const MADE_WITH = (baseUrl: string): string =>
  `<p class="foot">Hosted on <a href="${escapeHtml(baseUrl)}">AgenticPages</a></p>`;

export type ErrorKind =
  | "missing_home"
  | "not_found"
  | "forbidden"
  | "server_error"
  | "empty"
  | "method_not_allowed"
  | "bad_request";

const ERRORS: Record<
  ErrorKind,
  { status: number; title: string; heading: string; message: string }
> = {
  missing_home: {
    status: 404,
    title: "No home page",
    heading: "No home page published",
    message:
      "The site owner can select a default page in Files or publish an index.html file at the site root.",
  },
  not_found: {
    status: 404,
    title: "Page not found",
    heading: "Page not found",
    message: "There is nothing at this address.",
  },
  forbidden: {
    status: 403,
    title: "No access",
    heading: "You don't have access",
    message:
      "This page is private and your email isn't on its list. Ask the owner to share it with you.",
  },
  server_error: {
    status: 500,
    title: "Something went wrong",
    heading: "Something went wrong",
    message: "We couldn't load this page. Try again in a moment.",
  },
  empty: {
    status: 404,
    title: "Nothing published yet",
    heading: "Nothing published yet",
    message: "This site exists but has no content yet. Check back soon.",
  },
  method_not_allowed: {
    status: 405,
    title: "Method not allowed",
    heading: "Method not allowed",
    message: "This address only answers GET and HEAD requests.",
  },
  bad_request: {
    status: 400,
    title: "Bad request",
    heading: "Bad request",
    message: "We couldn't read this address.",
  },
};

/** Return the HTTP status for a hosted page error. */
export const errorStatus = (kind: ErrorKind): number => ERRORS[kind].status;

/** Render the hosted page error and a link back to AgenticPages. */
export function errorPage(kind: ErrorKind, baseUrl: string): string {
  const details = ERRORS[kind];
  return pageLayout({
    title: details.title,
    body: `<h1>${details.heading}</h1><p>${details.message}</p>${MADE_WITH(baseUrl)}`,
  });
}

/** The sign-in page for gated and private sites. Talks to /__ap/gate/* on the same host. */
export function gatePage(opts: {
  siteName: string;
  accessLevel: "gated" | "private";
  nonce: string;
  baseUrl: string;
}): string {
  const intro =
    opts.accessLevel === "private"
      ? "This page is shared with specific people. Enter your email and we'll send a code if you're on the list."
      : "Enter your email and we'll send you a 6-digit code.";
  const script = `
const $=(id)=>document.getElementById(id);
const status=(m,err)=>{const s=$("status");s.textContent=m;s.className="status"+(err?" err":"")};
async function post(path,body){
  const r=await fetch("/__ap/gate/"+path,{method:"POST",credentials:"same-origin",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
  let d={};try{d=await r.json()}catch{}
  if(!r.ok)throw new Error((d.error&&d.error.message)||"Something went wrong");
  return d;
}
let email="";
$("email-form").addEventListener("submit",async(e)=>{
  e.preventDefault();const b=e.target.querySelector("button");b.disabled=true;status("Sending…");
  try{email=$("email").value.trim();await post("send-code",{email});
    $("email-form").hidden=true;$("code-form").hidden=false;$("sent-to").textContent=email;$("code").focus();status("");}
  catch(x){status(x.message,true)}finally{b.disabled=false}
});
$("code-form").addEventListener("submit",async(e)=>{
  e.preventDefault();const b=e.target.querySelector("button");b.disabled=true;status("Checking…");
  try{await post("verify-code",{email,code:$("code").value.trim()});location.reload()}
  catch(x){status(x.message,true);b.disabled=false}
});
$("again").addEventListener("click",()=>{$("code-form").hidden=true;$("email-form").hidden=false;status("");$("email").focus()});
`;
  const body = `<h1>${escapeHtml(opts.siteName)}</h1><p>${intro}</p>
<form id="email-form" novalidate><label for="email">Email</label><input id="email" type="email" autocomplete="email" required placeholder="you@example.com"><button type="submit">Send code</button></form>
<form id="code-form" hidden novalidate><p>We sent a code to <strong id="sent-to"></strong>. It works for 10 minutes.</p><label for="code">6-digit code</label><input id="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required><button type="submit">Open page</button><br><button type="button" id="again" class="link">Use a different email</button></form>
<p id="status" class="status" role="status" aria-live="polite"></p>${MADE_WITH(opts.baseUrl)}`;
  return pageLayout({ title: `Sign in: ${opts.siteName}`, body, nonce: opts.nonce, script });
}

/** Wrapper that shows a PowerPoint file in Microsoft's viewer. The file link is signed and short-lived. */
export function presentationPage(opts: {
  title: string;
  embedUrl: string;
  downloadUrl: string;
}): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(opts.title)}</title>
<style>html,body{margin:0;height:100%;background:#111}iframe{border:0;width:100%;height:100%;display:block}.dl{position:fixed;right:12px;bottom:12px;background:#fff;color:#111;font:600 14px system-ui;padding:8px 12px;border-radius:8px;text-decoration:none}</style></head>
<body><iframe src="${escapeHtml(opts.embedUrl)}" title="${escapeHtml(opts.title)}" allowfullscreen></iframe><a class="dl" href="${escapeHtml(opts.downloadUrl)}" download>Download</a></body></html>`;
}
