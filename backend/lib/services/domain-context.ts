import type { Db } from "../helpers/db";
import type { Bindings } from "../types";

type Fetch = typeof fetch;
export type DomainContext = { env: Bindings; db: Db; fetch?: Fetch };
