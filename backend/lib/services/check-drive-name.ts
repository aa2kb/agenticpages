import { badRequest } from "../helpers/errors";

// Identity comes from the database. A user-controlled name never grants privileges.
/** Reject names that cannot be used for a shared drive. */
export function checkDriveName(name: string): void {
  const normalized = name
    .normalize("NFKC")
    .replaceAll(/\p{Default_Ignorable_Code_Point}/gu, "")
    .trim()
    .replaceAll(/\s+/gu, " ");
  if (normalized.toLowerCase() === "personal drive") {
    throw badRequest("Personal Drive is reserved. Choose a different name.", "reserved_drive_name");
  }
}
