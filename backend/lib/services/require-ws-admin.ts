/** Workspaces, members and the activity feed (docs/features/team-workspaces.md). */
import type { Context } from "hono";

import { forbidden } from "../helpers/errors";
import type { AppEnv } from "../types";
import { resolveWorkspace } from "./resolve-workspace";
import type { WsAccess } from "./resolve-workspace";

/** Resolve a workspace and enforce administrator access. */
export async function requireWsAdmin(c: Context<AppEnv>, ref: string): Promise<WsAccess> {
  const access = await resolveWorkspace(c, ref);
  if (!access.admin) throw forbidden("Only workspace owners and admins can do this");
  return access;
}
