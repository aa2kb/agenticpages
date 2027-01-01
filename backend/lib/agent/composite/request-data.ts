import { ToolFailureError } from "../tool-failure-error";
import type { ApiCall, ApiRequest } from "../tool-types";

const FIRST_ERROR = 400;

/** Makes an API call and gives its data. Stops the tool with the API's own answer when the call fails. */
export async function requestData(call: ApiCall, request: ApiRequest): Promise<unknown> {
  const result = await call(request);
  if (result.status >= FIRST_ERROR) throw new ToolFailureError(result);
  return result.data;
}
