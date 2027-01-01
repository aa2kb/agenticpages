import { randomId } from "./random-id";

export { randomId } from "./random-id";
export { randomHex } from "./random-hex";
export { toBase64Url } from "./to-base64-url";
export { fromBase64Url } from "./from-base64-url";
export { randomSecret } from "./random-secret";
export type IdPrefix =
  | "us"
  | "st"
  | "vr"
  | "fl"
  | "ak"
  | "ap"
  | "cc"
  | "ds"
  | "sh"
  | "va"
  | "gc"
  | "dm"
  | "ws"
  | "wm"
  | "fd"
  | "fm"
  | "cm"
  | "rc"
  | "ac";

/** Prefix a new random identifier with the record kind. */
export function newId(prefix: IdPrefix): string {
  return `${prefix}_${randomId(16)}`;
}
