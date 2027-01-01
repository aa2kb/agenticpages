import type { Version } from "../../db/schema";

/** Serialize a version with its activation state. */
export const versionView = (
  version: Version,
  activeVersion: number | null,
): {
  id: string;
  siteId: string;
  version: number;
  defaultPage: string | null;
  fileCount: number;
  totalSize: number;
  active: boolean;
  createdBy: string;
  createdAt: string;
} => ({
  id: version.id,
  siteId: version.siteId,
  version: version.version,
  defaultPage: version.defaultPage,
  fileCount: version.fileCount,
  totalSize: version.totalSize,
  active: version.version === activeVersion,
  createdBy: version.createdBy,
  createdAt: version.createdAt.toISOString(),
});
