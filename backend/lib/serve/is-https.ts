/** Check whether the incoming request uses HTTPS. */
export const isHttps = (request: Request): boolean => new URL(request.url).protocol === "https:";
