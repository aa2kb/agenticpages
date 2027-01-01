/** Workspaces, members and the activity feed (docs/features/team-workspaces.md). */

import type { User } from "../../db/schema";
import type { Db } from "../helpers/db";
import { acceptInvitations } from "./accept-invitations";
import { ensurePersonalWorkspace } from "./personal-workspace";

/** Sets up a signed-in user: their own workspace and any invitations waiting for them. */
export async function onSignIn(db: Db, user: User): Promise<void> {
  await ensurePersonalWorkspace(db, user);
  await acceptInvitations(db, user);
}
