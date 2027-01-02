const TEN_MINUTES_MS = 600_000;
/** Request count, fixed window and optional rejection message for one counter. */
export type RatePolicy = {
  readonly limit: number;
  readonly windowMs: number;
  readonly message?: string;
};
/** Requests per minute for one API key or console session, across every endpoint. */
export const GLOBAL_LIMIT_PER_MINUTE = 600;
/** Limits by operation. Keys remain scoped to the caller at each call site. */
export const limits = {
  api: {
    limit: GLOBAL_LIMIT_PER_MINUTE,
    windowMs: 60_000,
    message: "Too many requests. Slow down and try again after Retry-After seconds",
  },
  comment: {
    limit: 30,
    windowMs: TEN_MINUTES_MS,
    message: "You're commenting very fast. Try again in a few minutes",
  },
  exchangeIp: { limit: 30, windowMs: TEN_MINUTES_MS },
  exchangeApp: { limit: 60, windowMs: 60_000 },
  start: { limit: 20, windowMs: TEN_MINUTES_MS },
  pollIp: { limit: 1200, windowMs: TEN_MINUTES_MS },
  poll: { limit: 120, windowMs: TEN_MINUTES_MS },
  lookup: { limit: 60, windowMs: TEN_MINUTES_MS },
  approve: { limit: 30, windowMs: TEN_MINUTES_MS },
  session: { limit: 30, windowMs: TEN_MINUTES_MS },
  readerIp: { limit: 30, windowMs: TEN_MINUTES_MS },
  readerEmail: { limit: 5, windowMs: TEN_MINUTES_MS },
  readerVerify: { limit: 60, windowMs: TEN_MINUTES_MS },
  gateIp: { limit: 30, windowMs: TEN_MINUTES_MS },
  gateEmail: { limit: 5, windowMs: TEN_MINUTES_MS },
  gateVerify: { limit: 60, windowMs: TEN_MINUTES_MS },
  measure: { limit: 180, windowMs: 60_000 },
  sender: { limit: 100, windowMs: 3_600_000 },
  recipient: { limit: 5, windowMs: 3_600_000 },
  inviteOpen: { limit: 60, windowMs: TEN_MINUTES_MS },
  inviteCode: {
    limit: 10,
    windowMs: 86_400_000,
    message: "Too many codes for this invitation. Ask the sender for a new link",
  },
} as const satisfies Readonly<Record<string, RatePolicy>>;
