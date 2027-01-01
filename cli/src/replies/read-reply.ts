import { parseJson } from "../../../backend/lib/helpers/parse-json";
import { CliError } from "../types";
import type { RequestOptions } from "../types";

async function readBytes(response: Response): Promise<Uint8Array> {
  if (response.headers.get("content-type")?.split(";")[0] !== "application/octet-stream") {
    throw new CliError("Expected file bytes from the API.", {
      code: "unexpected_response",
      status: response.status,
    });
  }
  return new Uint8Array(await response.arrayBuffer());
}

/** Read a successful response once. Never include the payload in a diagnostic. */
export async function readReply<T>(
  response: Response,
  options: RequestOptions<T>,
  apiUrl: string,
): Promise<T> {
  const value: unknown = options.binary
    ? await readBytes(response)
    : parseJson((await response.text()) || "{}");
  if (options.check(value)) return value;
  const message =
    value === undefined
      ? `The server did not answer with JSON. Check --api-url (${apiUrl})`
      : "The server returned an unexpected response. Check --api-url.";
  throw new CliError(message, { code: "unexpected_response", status: response.status });
}
