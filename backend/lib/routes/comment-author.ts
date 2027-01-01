import type { Comment } from "../../db/schema";
import type { Identity } from "./identify";

/** Match the author without granting edit rights through a reader invitation. */

export const isMine = (who: Identity, c: Comment): boolean =>
  Boolean(
    who.email &&
    c.authorEmail.toLowerCase() === who.email &&
    !(who.kind === "reader" && who.inviteRole && c.authorUserId),
  );
