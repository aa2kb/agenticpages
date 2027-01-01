import type { Site } from "../../db/schema";
import type { Db } from "../helpers/db";
import type { HostKind } from "../helpers/hosts";
import type { Bindings } from "../types";

type Ctx = Pick<ExecutionContext, "waitUntil">;
export type UserHost = Extract<HostKind, { kind: "site" | "custom" }>;

export type Hosting = { request: Request; url: URL; env: Bindings; ctx: Ctx; db: Db };
export type Delivery = Hosting & { site: Site };
