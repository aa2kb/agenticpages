import type { Context } from "hono";

import { loadAccess } from "../services/permissions";
import type { AccessCtx } from "../services/permissions";
import type { WsAccess } from "../services/workspaces";
import type { AppEnv } from "../types";

/** Load directory grants for the current user and workspace. */

export async function accessFor(c: Context<AppEnv>, ws: WsAccess): Promise<AccessCtx> {
  const user = c.get("user");
  return loadAccess(c.get("db"), ws.workspace, { userId: user.id, email: user.email });
}
