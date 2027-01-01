import { isHttps } from "./is-https";
import { viewerCookieName } from "./viewer-cookie-name";

/** Expire the viewer cookie on this origin. */
export const clearViewerCookie = (request: Request): string => {
  const https = isHttps(request);
  return `${viewerCookieName(https)}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${https ? "; Secure" : ""}`;
};
