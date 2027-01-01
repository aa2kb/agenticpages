import { isRecord } from "../../helpers/is-record";
import type { ApiCall } from "../tool-types";
import { requestData } from "./request-data";
import { stopTool } from "./stop-tool";

const BAD_GATEWAY = 502;

/** The number of the version in an API answer. */
function readVersionNumber(data: unknown): number | null {
  const version = isRecord(data) && "version" in data ? data.version : data;
  if (typeof version === "number") return version;
  return isRecord(version) && typeof version.version === "number" ? version.version : null;
}

/** The version that the files go to: the one that the caller asked for, or a new empty one. */
export async function openVersion(call: ApiCall, path: string, asked: unknown): Promise<number> {
  if (typeof asked === "number") return asked;
  const data = await requestData(call, {
    method: "POST",
    path: `${path}/versions`,
    query: { empty: "true" },
  });
  return (
    readVersionNumber(data) ??
    stopTool("internal_error", "The API did not return a version number", BAD_GATEWAY)
  );
}
