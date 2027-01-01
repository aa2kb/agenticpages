import { HttpError } from "./http-error";
/** Report a conflict with the current resource state. */
export const conflict = (message: string, code = "conflict"): HttpError =>
  new HttpError(409, code, message);
