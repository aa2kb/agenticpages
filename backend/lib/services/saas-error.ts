import { HttpError } from "../helpers/errors";

/** Build the API error for a hostname provider failure. */
export const saasError = (message: string): HttpError => new HttpError(502, "saas_error", message);
