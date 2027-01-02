import { maskEmail } from "../helpers/mask-email";
import { atLeast } from "../services/permissions";
import type { PageRole } from "../services/permissions";

/** One person, by address, with their role on one page, folder or drive. */
export type Reader = { who: { email: string | null }; role: PageRole };

/** Somebody's address as this person may see it: in full for editors and for its owner, else shortened. */
export function emailFor({ who, role }: Reader, email: string): string {
  const isOwn = email.toLowerCase() === who.email?.toLowerCase();
  return isOwn || atLeast(role, "edit") ? email : maskEmail(email);
}
