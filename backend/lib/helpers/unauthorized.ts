import { HttpError } from "./http-error";
/** Request authentication when a session or API key is missing or invalid. */
export const unauthorized = (message = "Sign in or send an API key"): HttpError =>
  new HttpError(401, "unauthorized", message);
