import { HttpError } from "../helpers/errors";

/** Return a generic account verification error without provider details. */

export const unavailable = (): HttpError =>
  new HttpError(503, "identity_unavailable", "Account verification unavailable");
