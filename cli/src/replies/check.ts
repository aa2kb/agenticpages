import { isRecord } from "../../../backend/lib/helpers/is-record";

/** Narrow the original payload so JSON output retains fields the CLI does not display. */
export type Check<T> = (input: unknown) => input is T;
type Fields = Readonly<Record<string, Check<unknown>>>;
/** Infer a command result directly from its runtime check. */
export type Result<C> = C extends Check<infer Value> ? Value : never;
type Shape<F extends Fields> = {
  [K in keyof F as undefined extends Result<F[K]> ? never : K]: Result<F[K]>;
} & {
  [K in keyof F as undefined extends Result<F[K]> ? K : never]?: Exclude<Result<F[K]>, undefined>;
};

function object<F extends Fields>(fields: F): Check<Shape<F>> {
  const entries = Object.entries(fields);
  return (input): input is Shape<F> =>
    isRecord(input) &&
    entries.every(([key, matches]) => matches(Object.hasOwn(input, key) ? input[key] : undefined));
}

function listOf<T>(item: Check<T>): Check<T[]> {
  return (input): input is T[] => Array.isArray(input) && input.every((value) => item(value));
}

function dictionary<T>(entry: Check<T>): Check<Record<string, T>> {
  return (input): input is Record<string, T> =>
    isRecord(input) && Object.values(input).every((value) => entry(value));
}

function optional<T>(matches: Check<T>): Check<T | undefined> {
  return (input): input is T | undefined => input === undefined || matches(input);
}

function nullable<T>(matches: Check<T>): Check<T | null> {
  return (input): input is T | null => input === null || matches(input);
}

function both<A, B>(first: Check<A>, second: Check<B>): Check<A & B> {
  return (input): input is A & B => first(input) && second(input);
}

const text = (input: unknown): input is string => typeof input === "string";
const number = (input: unknown): input is number =>
  typeof input === "number" && Number.isFinite(input);

/** Primitive checks and constructors for the fields read by each command. */
export const check = {
  object,
  list: listOf,
  dictionary,
  optional,
  nullable,
  both,
  text,
  number,
  record: isRecord,
  boolean: (input: unknown): input is boolean => typeof input === "boolean",
  cell: (input: unknown): input is string | number | null =>
    input === null || text(input) || number(input),
  bytes: (input: unknown): input is Uint8Array => input instanceof Uint8Array,
} as const;
