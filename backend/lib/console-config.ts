import type { ConsoleConfig } from "./console";
import type { Bindings } from "./types";
/** Select the public configuration values the signed-in console needs. */
export function consoleConfig(env: Bindings): ConsoleConfig {
  const key = env.CLERK_PUBLISHABLE_KEY ?? "";
  // A publishable key always starts with pk_; anything else (a secret pasted by mistake) is never served.
  return {
    clerkPublishableKey: key.startsWith("pk_") ? key : "",
    apiUrl: env.APP_URL,
    appUrl: env.APP_URL,
    publicUrl: env.PUBLIC_URL,
  };
}
