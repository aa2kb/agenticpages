import { logUnlessMalformed } from "./log-unless-malformed";

/** The JSON body of a request or response, or null when it is not valid JSON or can't be read. */
export async function readJson(source: Pick<Body, "json">): Promise<unknown> {
  return source.json<unknown>().catch(logUnlessMalformed("json.read_body"));
}
