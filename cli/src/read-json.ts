import { parseJson } from "../../backend/lib/helpers/parse-json";
import { readText } from "./read-text";

/** The JSON of an answer, or null when it is something else. */
export async function readJson(response: Response): Promise<unknown> {
  return parseJson(await readText(response)) ?? null;
}
