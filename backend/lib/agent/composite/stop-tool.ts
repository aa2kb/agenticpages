import { ToolFailureError } from "../tool-failure-error";

const INVALID_REQUEST = 400;

/** Stops a tool with an error in the shape of the API. */
export function stopTool(code: string, message: string, status = INVALID_REQUEST): never {
  throw new ToolFailureError({ status, data: { error: { code, message } } });
}
