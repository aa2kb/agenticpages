import type { SQL } from "drizzle-orm";
import { sql } from "drizzle-orm";
import type { Context } from "hono";

import { resolveWorkspace } from "../services/workspaces";
import type { AppEnv } from "../types";

/** The SQL condition that limits `sites s` to the chosen workspace, or nothing without a choice. */
export async function inSelectedWorkspace(
  c: Context<AppEnv>,
  workspace: string | undefined,
): Promise<SQL> {
  if (workspace === undefined) return sql``;
  const selected = await resolveWorkspace(c, workspace);
  return sql` and s.workspace_id = ${selected.workspace.id}`;
}
