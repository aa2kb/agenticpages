import type { Context } from "hono";

import { notFound } from "../helpers/errors";
import { randomSecret } from "../helpers/ids";
import { pageLayout } from "../serve/templates";
import type { AppEnv } from "../types";

/** Render the invitation confirmation page. */
export function invitationPage(c: Context<AppEnv>): string {
  if (new URL(c.req.url).origin !== new URL(c.env.APP_URL).origin) throw notFound();
  const nonce = randomSecret();
  c.header("cache-control", "private, no-store");
  c.header("referrer-policy", "no-referrer");
  c.header(
    "content-security-policy",
    `default-src 'none'; connect-src 'self'; script-src 'nonce-${nonce}'; style-src 'nonce-${
      nonce
    }'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
  );
  // A mail preview GET neither sees nor spends the token. No app bundle, analytics, query string or third-party scripts.
  return pageLayout({
    title: "Open your page | AgenticPages",
    body: `<p role="status">Opening your page…</p><noscript>Enable JavaScript to open this invitation.</noscript>`,
    nonce,
    script: `
const token=location.hash.slice(1);
history.replaceState(null,"",location.pathname);
async function openPage(){
  if(document.visibilityState!=="visible")return;
  document.removeEventListener("visibilitychange",openPage);
  const status=document.querySelector("p");
  try {
    const res=await fetch("/api/reader/invite",{method:"POST",headers:{"content-type":"application/json","x-ap-csrf":"1"},body:JSON.stringify({token})});
    if(res.ok) return location.replace((await res.json()).viewerUrl);
    status.textContent=res.status===409?"A different email is signed in. Open the original email link in a private window.":"This invitation is no longer available. Ask the sender for a new link.";
  }catch{status.textContent="Connection failed. Reopen the link from your email."}
}
document.addEventListener("visibilitychange",openPage);
openPage();
`,
  });
}
