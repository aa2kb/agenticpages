import type { Bindings } from "../types";
import { HttpError } from "./errors";

/** The secret that signs reader sessions. Without one, reader sign-in is off. */
export function readTokenSecret(env: Pick<Bindings, "TOKEN_ENCRYPTION_KEY">): string {
  if (env.TOKEN_ENCRYPTION_KEY) return env.TOKEN_ENCRYPTION_KEY;
  throw new HttpError(503, "not_configured", "Sign-in isn't available right now");
}
