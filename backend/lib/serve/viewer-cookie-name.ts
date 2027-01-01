/** `__Host-` names can't be set or overwritten from a sibling host (docs/decisions/user-content-domain.md). */
export const viewerCookieName = (https: boolean): "__Host-ap_viewer" | "ap_viewer" =>
  https ? "__Host-ap_viewer" : "ap_viewer";
