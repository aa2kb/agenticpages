import { identityFrom } from "./identity-from";
import { unavailable } from "./identity-unavailable";
import { readClerk } from "./read-clerk";
import type { Identity } from "./users";

/** Look up one Clerk user and verify the returned identity. */
export async function readClerkUser(secret: string, id: string): Promise<Identity | null> {
  const data = await readClerk(secret, `users/${encodeURIComponent(id)}`, "user");
  if (data === null) return null;
  const who = identityFrom(data);
  if (who.clerkId !== id) throw unavailable();
  return who;
}
