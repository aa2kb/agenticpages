import type { HasDefault, NotNull } from "drizzle-orm";
import { customType } from "drizzle-orm/pg-core";
import type { PgCustomColumnBuilder, ConvertCustomConfig } from "drizzle-orm/pg-core";

type EpochValue = { data: Date; driverData: number | string };
/** A required timestamp column with a default value. */
export type TimestampColumn<Name extends string> = HasDefault<
  NotNull<PgCustomColumnBuilder<ConvertCustomConfig<Name, EpochValue>>>
>;
/** Store epoch milliseconds as bigint. PostgreSQL may return a decimal string. */
export const epoch = customType<EpochValue>({
  dataType: () => "bigint",
  toDriver: (value) => value.getTime(),
  fromDriver: (value) => new Date(Number(value)),
});
/** Keep the numeric flags used by analytics queries. */
export const flag = customType<{ data: boolean; driverData: number | string }>({
  dataType: () => "smallint",
  toDriver: Number,
  fromDriver: (value) => Number(value) === 1,
});

/** Read the current time when a row is written. */
export const now = (): Date => new Date();
