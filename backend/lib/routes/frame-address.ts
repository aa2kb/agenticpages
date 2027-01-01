import type { Context } from "hono";

import type { Site, frameTickets } from "../../db/schema";
import { notFound } from "../helpers/errors";
import { signToken } from "../helpers/hash";
import { frameEntry } from "../serve/source";
import { viewerParent, usesSource } from "../serve/viewer-shell";
import { siteUrl } from "../services/sites";
import type { AppEnv } from "../types";
import type { Identity } from "./identify";

const ENTER_SECONDS = 120;

type Credential = (typeof frameTickets.$inferSelect)["credential"];
type Frame = { who: Identity; to: string; root: string | null; proof: string | undefined };
function viewerCredential(c: Context<AppEnv>, who: Identity): Credential {
  if (who.kind === "reader") {
    return {
      readerEpoch: who.epoch,
      expires: who.expires,
      challenge: who.challenge,
      inviteSession: who.inviteSession,
    };
  }
  const session = c.get("session");
  const key = c.get("apiKey");

  if (session) return { session: session.id };
  if (key) return { apiKey: key.id };
  if (who.kind === "user") throw notFound("No such session");
  return null;
}
async function sourceAddress(
  c: Context<AppEnv>,
  site: Site,
  { who, root, to, proof }: Frame,
): Promise<string | null> {
  if (!proof) return null;
  const db = c.get("db");
  const parent = await viewerParent(c.env, site, proof);
  if (!parent) throw notFound("No such page");
  if (parent !== new URL(root ?? siteUrl(c.env, site)).hostname) throw notFound("No such page");

  const credential = viewerCredential(c, who);
  const frameUrl = await frameEntry(db, c.env, {
    site,
    parent,
    email: who.email,
    path: to,
    credential,
    request: c.req.raw,
  });
  if (!frameUrl) throw notFound("No such page");
  return frameUrl;
}
/** Build a viewer address only after access is granted and check source frame proof. */

export async function frameAddress(
  c: Context<AppEnv>,
  site: Site,
  frame: Frame,
): Promise<string | null> {
  if (usesSource(c.env, site.subdomain)) return sourceAddress(c, site, frame);
  const { who, to } = frame;
  if (site.accessLevel === "public") return `${siteUrl(c.env, site)}${to}`;
  if (who.email && c.env.TOKEN_ENCRYPTION_KEY) {
    const t = await signToken(c.env.TOKEN_ENCRYPTION_KEY, {
      t: "enter",
      inviteSession: who.kind === "reader" ? who.inviteSession : undefined,
      challenge: who.kind === "reader" ? who.challenge : undefined,
      sid: site.id,
      em: who.email,
      ep: site.viewerEpoch,
      exp: Date.now() + ENTER_SECONDS * 1000,
    });
    return `${siteUrl(c.env, site)}/__ap/enter?t=${encodeURIComponent(t)}&to=${encodeURIComponent(to)}`;
  }

  return null;
}
