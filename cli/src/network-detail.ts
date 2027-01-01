import { isRecord } from "../../backend/lib/helpers/is-record";
import { errorMessage } from "./error-message";

/** Prefer the network cause code to a generic fetch error when it is available. */
export function networkDetail(error: unknown): string {
  if (isRecord(error) && isRecord(error.cause)) {
    const { code, message } = error.cause;
    if (typeof code === "string") return code;
    if (typeof message === "string") return message;
  }
  return errorMessage(error);
}
