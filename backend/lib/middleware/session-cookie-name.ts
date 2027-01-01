/** Choose the console session cookie name for this connection. */
export const sessionCookieName = (appUrl: string): "__Host-ap_session" | "ap_session" =>
  appUrl.startsWith("https:") ? "__Host-ap_session" : "ap_session";
