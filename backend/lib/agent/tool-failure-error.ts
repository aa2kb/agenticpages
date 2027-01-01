import type { ApiResult } from "./tool-types";

/** Stops a hand-written tool when an API call fails. The tool's result is then that API answer. */
export class ToolFailureError extends Error {
  override readonly name = "ToolFailureError";
  readonly result: ApiResult;

  constructor(result: ApiResult) {
    super("The tool stopped at a failed API call");
    this.result = result;
  }
}
