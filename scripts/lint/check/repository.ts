/** One repository under check. */
export type Repository = {
  /** Our own files that Git tracks or would track, without the ignored patterns. */
  readonly files: readonly string[];
  /** The patterns of files that the checks skip: stock, generated and build files. */
  readonly ignored: readonly string[];
  readonly name: string;
  readonly root: string;
  /** The files that the ignored patterns leave out. */
  readonly skipped: readonly string[];
};
