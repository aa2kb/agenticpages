import { badRequest } from "../helpers/errors";

/** The one refusal for every link that is used, expired, replaced, revoked or unknown. */
export const invalidInvitation = (): ReturnType<typeof badRequest> =>
  badRequest("This invitation is no longer available", "invalid_invite");
