import { check } from "./check";

const deviceStatus = (value: unknown): value is "pending" | "approved" | "denied" | "expired" =>
  value === "pending" || value === "approved" || value === "denied" || value === "expired";
const isMe = check.object({
  user: check.object({
    id: check.text,
    email: check.text,
    firstName: check.nullable(check.text),
    lastName: check.nullable(check.text),
    isAdmin: check.boolean,
  }),
  via: check.text,
});
/** Fields used by account commands. Additional fields pass through unchanged. */
export const accountReplies = {
  identity: isMe,
  device: check.object({
    deviceCode: check.text,
    userCode: check.text,
    verificationUri: check.text,
    verificationUriComplete: check.text,
    expiresIn: check.number,
    interval: check.number,
  }),
  poll: check.object({
    status: deviceStatus,
    apiKey: check.optional(check.text),
    user: check.optional(check.object({ email: check.text })),
  }),
  health: check.object({ status: check.text, database: check.boolean }),
} as const;
