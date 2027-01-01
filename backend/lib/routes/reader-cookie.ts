/** Choose the reader cookie name for this connection. */
export const readerCookieName = (appUrl: string): string =>
  appUrl.startsWith("https:") ? "__Host-ap_reader" : "ap_reader";
