/** One thing a check found wrong, in any language. */
export type Problem = {
  readonly file: string;
  readonly line: number;
  readonly message: string;
  /** The rule name as it is written in a disable comment. */
  readonly rule: string;
  /** The function a limit was broken in. */
  readonly subject?: string;
  /** 1 for most rules. For a limit: how far over it the code is. */
  readonly weight: number;
};
