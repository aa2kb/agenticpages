import type { Context } from "hono";

import { notFound } from "../helpers/errors";
import { randomSecret } from "../helpers/ids";
import { pageLayout } from "../serve/templates";
import type { AppEnv } from "../types";
import { invitationScript } from "./invitation-script";

const invitationBody = `<h1 id="title">Open your page</h1>
<p id="intro" role="status">Opening your page…</p>
<form id="send" hidden><button type="submit">Email me the code</button><br><button type="button" id="have" class="link">I already have a code</button></form>
<form id="enter" hidden novalidate><label for="code">6-digit code</label><input id="code" inputmode="numeric" autocomplete="one-time-code" aria-describedby="error"><button type="submit">Open page</button><br><button type="button" id="again" class="link">Email me a new code</button></form>
<p id="error" class="status err" role="alert"></p><noscript>Enable JavaScript to open this invitation.</noscript>`;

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
  // A mail preview GET neither sees the token, spends it nor sends a code. No app bundle, analytics, query string or
  // third-party scripts.
  return pageLayout({
    title: "Open your page | AgenticPages",
    body: invitationBody,
    nonce,
    script: invitationScript,
  });
}
