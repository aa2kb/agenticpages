import { HttpError } from "./http-error";
/** Report an absent or inaccessible resource. */
export const notFound = (what = "Not found"): HttpError => new HttpError(404, "not_found", what);
