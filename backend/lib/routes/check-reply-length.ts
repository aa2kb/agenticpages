import { REPLY_MAX } from "../contracts/comments";
import { badRequest } from "../helpers/errors";

/** Replies are shorter than threads. */
export function checkReplyLength(text: string): void {
  if (text.length > REPLY_MAX) {
    throw badRequest(`Replies can be up to ${REPLY_MAX} characters`, "too_long");
  }
}
