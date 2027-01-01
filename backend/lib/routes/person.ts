import type { User } from "../../db/schema";
import type { Person } from "../contracts/directory";
import type { z } from "../helpers/openapi";
import { displayName } from "../services/workspaces";

/** Build directory owner metadata, retaining the ID if the account is unavailable. */

export const person = (
  account: Pick<User, "id" | "email" | "firstName" | "lastName" | "profileImageUrl"> | undefined,
  fallbackId: string,
): z.infer<typeof Person> =>
  account
    ? {
        id: account.id,
        email: account.email,
        name: displayName(account),
        imageUrl: account.profileImageUrl,
      }
    : { id: fallbackId, email: "", name: null, imageUrl: null };
