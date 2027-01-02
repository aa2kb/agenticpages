/**
 * The page viewer on an enabled domain: who is reading, whether they may open the page, the frame address,
 * the workspace header and the comments switch. Also reader sign-in: people without an account verify their email
 * with a code on the app host so they can open shared pages and comment. See docs/features/team-workspaces.md.
 */

import type { OpenAPIHono } from "@hono/zod-openapi";
import { eq, sql } from "drizzle-orm";
import { deleteCookie } from "hono/cookie";

import { readers } from "../../db/schema";
import {
  emailImage,
  openInvite,
  sendInviteCode,
  useInvite,
  readerLogout,
  readerMe,
} from "../contracts/reader";
import { viewPage } from "../contracts/viewer";
import { apiError } from "../helpers/api-error";
import { notFound } from "../helpers/errors";
import { logFailure } from "../helpers/log-failure";
import { paused } from "../helpers/read-only";
import { invitationImage } from "../services/invite-activity";
import {
  clearInvites,
  invitationPage,
  redeemPageLink,
  sendInvitationCode,
} from "../services/page-invites";
import type { AppEnv } from "../types";
import { identify } from "./identify";
import { liveSiteByLabel } from "./live-site-by-label";
import { pageIdentity } from "./page-identity";
import { readerCookieName } from "./reader-cookie";
import { sameOrigin } from "./reader-origin";
import { registerReaderSend } from "./reader-send";
import { registerReaderVerify } from "./reader-verify";
import { track } from "./track-view";
import { viewFor } from "./view-for";

function registerView(api: OpenAPIHono<AppEnv>): void {
  api.openapi(viewPage, async (c) => {
    const { label } = c.req.valid("param");
    const query = c.req.valid("query");
    const site = await liveSiteByLabel(c.get("db"), label);
    if (!site) throw notFound("No such page");
    const who = await pageIdentity(c, site);
    const { ws, ...view } = await viewFor(c, site, {
      who,
      path: query.path ?? "/",
      proof: c.req.header("X-AP-Viewer-Proof"),
    });
    if (
      !paused(c.env) &&
      view.access === "allow" &&
      query.track !== "false" &&
      (!view.domainViewer || view.frameUrl)
    ) {
      await track(c, site, { ws, who }).catch(logFailure("analytics.record_view"));
    }
    c.header("cache-control", "private, no-store");
    return c.json(view, 200);
  });
}

/** Register viewer identity and reader verification endpoints. */
export function registerViewer(api: OpenAPIHono<AppEnv>): void {
  api.openapi(emailImage, invitationImage);
  api.openapi(openInvite, (c) => c.html(invitationPage(c), 200));
  api.openapi(useInvite, async (c) => {
    const { email: signedIn } = await identify(c);
    const result = await redeemPageLink(c, { ...c.req.valid("json"), signedIn });
    if ("viewerUrl" in result) return c.json(result, 200);
    const refusal = apiError("code_required", "Enter the code we send to the invited email");
    return c.json({ ...refusal, email: result.codeGoesTo }, 403);
  });
  api.openapi(sendInviteCode, async (c) => {
    const { email: signedIn } = await identify(c);
    await sendInvitationCode(c, { ...c.req.valid("json"), signedIn });
    return c.json({ ok: true as const }, 200);
  });

  registerView(api);
  registerReaderSend(api);
  registerReaderVerify(api);
  api.openapi(readerLogout, async (c) => {
    sameOrigin(c);
    const who = await identify(c);
    if (who.kind === "reader") {
      await c
        .get("db")
        .update(readers)
        .set({ epoch: sql`${readers.epoch} + 1` })
        .where(eq(readers.email, who.email));
    }
    await clearInvites(c);
    deleteCookie(c, readerCookieName(c.env.APP_URL), {
      path: "/",
      secure: c.env.APP_URL.startsWith("https:"),
    });
    return c.json({ ok: true as const }, 200);
  });

  api.openapi(readerMe, async (c) => {
    const who = await identify(c);
    c.header("cache-control", "private, no-store");
    return c.json({ me: { kind: who.kind, email: who.email, name: who.name } }, 200);
  });
}
