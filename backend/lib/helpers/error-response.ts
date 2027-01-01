import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";

import type { AppEnv } from "../types";
import { apiError } from "./api-error";
import { HttpError, codeForStatus } from "./errors";
import { readFailureCode } from "./read-failure-code";
import { writeLog } from "./write-log";

const BAD_REQUEST = 400;
const PAYLOAD_TOO_LARGE = 413;
const INTERNAL_ERROR = 500;

function describeException({ message, status }: HTTPException): ReturnType<typeof apiError> {
  if (status === BAD_REQUEST && /json/iu.test(message)) {
    return apiError("invalid_json", "The request body is not valid JSON");
  }
  const standard =
    status === PAYLOAD_TOO_LARGE ? "The request body is too large" : "Invalid request";
  return apiError(codeForStatus(status), message || standard);
}

/** Turns every thrown error into `{ error: { code, message } }`. Unknown errors are logged without their message. */
export function errorResponse(error: Error, c: Context<AppEnv>): Response {
  if (error instanceof HttpError) {
    const { code, details, headers, message, status } = error;
    return c.json(apiError(code, message, { details }), status, headers);
  }
  if (error instanceof HTTPException) return c.json(describeException(error), error.status);
  writeLog({ code: readFailureCode(error), level: "error", operation: "api.request" });
  return c.json(apiError("internal_error", "Something went wrong"), INTERNAL_ERROR);
}
