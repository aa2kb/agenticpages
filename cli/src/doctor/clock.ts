import type { Check } from "../doctor";
/** Clock skew limits. Upload links and sign-in codes expire, so a clock far off breaks them. */
export const SKEW_WARN_MS = 30_000;
export const SKEW_FAIL_MS = 300_000;

/** Compare client and server clocks against the upload and sign-in limits. */
export function checkClock(skewMs: number | null): Check {
  if (skewMs === null) {
    return {
      name: "clock",
      status: "warn",
      detail: "The server sent no time, so the clock was not checked",
    };
  }
  const seconds = Math.round(Math.abs(skewMs) / 1000);
  const side = skewMs > 0 ? "ahead of" : "behind";
  if (Math.abs(skewMs) <= SKEW_WARN_MS) {
    return {
      name: "clock",
      status: "ok",
      detail: seconds <= 1 ? "In step with the server" : `${seconds} s ${side} the server`,
    };
  }
  return {
    name: "clock",
    status: Math.abs(skewMs) > SKEW_FAIL_MS ? "fail" : "warn",
    detail: `${seconds} s ${side} the server`,
    fix: "Turn on automatic date and time in your system settings. Upload links and sign-in codes expire, so a wrong clock breaks them.",
  };
}
