import { badRequest } from "../helpers/errors";

/** The one refusal for every code that is wrong, expired, replaced or used. */
export const invalidCode = (): ReturnType<typeof badRequest> =>
  badRequest("That code is wrong or has expired", "invalid_code");
