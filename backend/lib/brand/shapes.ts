import { MARK_PATH, WORDMARK_PATH } from "./brand-paths";

export const BRAND_INK = "#0E1833";
export const BRAND_ACCENT = "#FF5C35";
export const WHITE = "#FFFFFF";

export type BrandShape = {
  viewBox: string;
  x: number;
  y: number;
  width: number;
  height: number;
  d: string;
};

/** Single-color masks for clients that can only fill a path. */
export const MARK: BrandShape = {
  viewBox: "0 0 512 512",
  x: 0,
  y: 0,
  width: 512,
  height: 512,
  d: MARK_PATH,
};
export const WORDMARK: BrandShape = {
  viewBox: "628 106 2124 292",
  x: 628,
  y: 106,
  width: 2124,
  height: 292,
  d: WORDMARK_PATH,
};
