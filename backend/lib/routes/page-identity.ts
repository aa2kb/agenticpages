import type { Context } from "hono";

import type { Site } from "../../db/schema";
import { invitedReader } from "../services/page-invites";
import type { AppEnv } from "../types";
import type { Identity } from "./identify";
import { identify } from "./identify";

/** Resolve the identity presented to a page. */
export async function pageIdentity(c: Context<AppEnv>, site: Site): Promise<Identity> {
  const who = await identify(c);
  return who.kind === "anonymous" ? ((await invitedReader(c, site)) ?? who) : who;
}
