import { isWorkspaceAdmin } from "../services/permissions";
import type { PageRole, WsRole } from "../services/permissions";
import type { Reader } from "./email-for";

type Caller = { who: Reader["who"]; wsRole: WsRole | null };

/**
 * Who reads the people of a folder or drive. They are all workspace members, and workspace administrators
 * have every member's address in the member list, also when somebody's Personal Drive is read-only for them.
 */
export const folderReader = ({ who, wsRole }: Caller, role: PageRole): Reader => ({
  who,
  role: isWorkspaceAdmin(wsRole) ? "manage" : role,
});
