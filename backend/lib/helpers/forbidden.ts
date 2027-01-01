import { HttpError } from "./http-error";
/** Reject an action outside the signed-in user’s permissions. */
export const forbidden = (message = "You don't have access to this"): HttpError =>
  new HttpError(403, "forbidden", message);
