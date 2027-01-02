import type { User } from "../../db/schema";
import type { Person } from "../contracts/directory";
import type { z } from "../helpers/openapi";
import { displayName } from "../services/workspaces";
import { emailFor } from "./email-for";
import type { Reader } from "./email-for";

export type Account = Pick<User, "id" | "email" | "firstName" | "lastName" | "profileImageUrl">;

/** One person as the reader may see them, retaining the ID if the account is unavailable. */
export const person = (
  reader: Reader,
  account: Account | undefined,
  fallbackId: string,
): z.infer<typeof Person> =>
  account
    ? {
        id: account.id,
        email: emailFor(reader, account.email),
        name: displayName(account),
        imageUrl: account.profileImageUrl,
      }
    : { id: fallbackId, email: "", name: null, imageUrl: null };
