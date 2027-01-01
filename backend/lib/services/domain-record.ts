/** Workspaces, members and the activity feed (docs/features/team-workspaces.md). */

import type { Workspace } from "../../db/schema";

/** Build the DNS record used to verify a workspace domain. */
export const domainRecord = (ws: Workspace): { type: "TXT"; name: string; value: string } | null =>
  ws.domain && ws.domainToken
    ? {
        type: "TXT" as const,
        name: `_agenticpages.${ws.domain}`,
        value: `agenticpages-verification=${ws.domainToken}`,
      }
    : null;
