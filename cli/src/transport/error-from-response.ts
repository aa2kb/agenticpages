import { readErrorBody } from "../read-error-body";
import { CliError } from "../types";
import { parseRetryAfter } from "./parse-retry-after";

const HINTS: Record<number, string> = {
  401: "Sign in with `agenticpages login`, or set AGENTICPAGES_API_KEY.",
};

function responseHint(res: Response): string | null {
  let hint = HINTS[res.status] ?? null;
  if (res.status === 429) {
    const wait = parseRetryAfter(res.headers.get("retry-after"), Date.now());
    hint =
      wait === null
        ? "Too many requests. Wait a moment and try again."
        : `Too many requests. Try again in ${Math.ceil(wait / 1000)} s.`;
  }
  return hint;
}
/** Turns a failed response into a CliError with the server's code and message. */
export async function errorFromResponse(res: Response): Promise<CliError> {
  let code = `http_${res.status}`;
  let message = `The server answered ${res.status} ${res.statusText}`.trim();
  const body = await readErrorBody(res);
  if (body !== null) {
    if (typeof body.message === "string") message = body.message;
    if (typeof body.code === "string") code = body.code;
  } else if (!res.headers.get("content-type")?.includes("json")) {
    message = `Unexpected answer (${res.status}). Check --api-url`;
  }
  if (res.status === 401 && !/sign|key|expired/i.test(message)) {
    message = `Not signed in. ${message}`;
  }
  const hint = responseHint(res);
  return new CliError(message, { code, status: res.status, hint });
}
