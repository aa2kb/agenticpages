import { maskEmail } from "../helpers/mask-email";
import { atLeast } from "../services/permissions";
import type { PageRole } from "../services/permissions";
import type { Identity } from "./identify";

/** One person on one page. */
export type Reader = { who: Identity; role: PageRole };

/** Somebody's address as this person may see it: in full for editors of the page and for its owner, else shortened. */
export function emailFor({ who, role }: Reader, email: string): string {
  const isOwn = email.toLowerCase() === who.email?.toLowerCase();
  return isOwn || atLeast(role, "edit") ? email : maskEmail(email);
}
