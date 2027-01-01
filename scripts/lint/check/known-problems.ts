/** Per file, how many problems of each rule are still allowed. */
export type ProblemCounts = Readonly<Record<string, Readonly<Record<string, number>>>>;

/** The list of problems that older code still has. It can only get shorter. */
export type KnownProblems = {
  readonly problems: ProblemCounts;
  /** Which version of the rules the list was made with. */
  readonly rules: string;
};
