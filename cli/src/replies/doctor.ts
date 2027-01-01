import { check } from "./check";
/** Fields used by doctor commands. Additional fields pass through unchanged. */
export const doctorReplies = {
  user: check.object({ user: check.object({ email: check.text, isAdmin: check.boolean }) }),
} as const;
