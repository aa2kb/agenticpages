import type { Folder } from "../../db/schema";
import { notFound } from "../helpers/errors";

/** The folder and everything inside it. An unknown folder is not found. */
export function withSubfolders(folderMap: Map<string, Folder>, id: string): string[] {
  if (!folderMap.has(id)) throw notFound("No such folder");
  const inside = new Set([id]);
  // A set also visits what is added while it is read, so this reaches every level.
  for (const parent of inside) {
    for (const folder of folderMap.values()) if (folder.parentId === parent) inside.add(folder.id);
  }
  return [...inside];
}
