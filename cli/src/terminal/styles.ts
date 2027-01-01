import type { Style } from "../types";

const codes = {
  bold: 1,
  dim: 2,
  normal: 22,
  red: 31,
  green: 32,
  yellow: 33,
  cyan: 36,
  reset: 39,
} as const;
const styleText =
  (open: number, close: number): ((text: string) => string) =>
  (text: string) =>
    `\u001B[${open}m${text}\u001B[${close}m`;
const plain = (text: string): string => text;
/** Build terminal styling functions, returning unmodified text when color is disabled. */
export function makeStyle({ color }: { color: boolean }): Style {
  if (!color) {
    return { bold: plain, dim: plain, red: plain, green: plain, yellow: plain, cyan: plain };
  }
  return {
    bold: styleText(codes.bold, codes.normal),
    dim: styleText(codes.dim, codes.normal),
    red: styleText(codes.red, codes.reset),
    green: styleText(codes.green, codes.reset),
    yellow: styleText(codes.yellow, codes.reset),
    cyan: styleText(codes.cyan, codes.reset),
  };
}
