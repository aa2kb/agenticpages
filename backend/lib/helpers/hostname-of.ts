/** Lower-case hostname without port. */
export function hostnameOf(request: Request): string {
  return new URL(request.url).hostname.toLowerCase();
}
