import type { Folder } from "../../db/schema";

/** Whether this is the person's own Personal Drive. Everybody has one in each workspace. */
export function isOwnDrive(folderRow: Folder, userId: string): boolean {
  return folderRow.personal && folderRow.kind === "drive" && folderRow.ownerId === userId;
}
