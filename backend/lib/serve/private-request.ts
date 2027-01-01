/** Honor browser privacy signals before recording visits. */
export function privateRequest(req: Request): boolean {
  return req.headers.get("sec-gpc") === "1" || req.headers.get("dnt") === "1";
}
