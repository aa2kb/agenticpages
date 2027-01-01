import { HttpError } from "./http-error";
/** Reject invalid input with a field or operation error code. */
export const badRequest = (message: string, code = "invalid_request"): HttpError =>
  new HttpError(400, code, message);
