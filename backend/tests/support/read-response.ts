import { isRecord } from "../../lib/helpers/is-record";
import { responseBodies, responseFields } from "./response-fields";

type Schema = { parse: (value: unknown) => unknown };
type Outputs<S extends Record<string, Schema>> = { [K in keyof S]: ReturnType<S[K]["parse"]> };
type Parsers<Shape> = { readonly [K in keyof Shape]: { parse: (value: unknown) => Shape[K] } };
export type Fields = Outputs<typeof responseFields>;
export type Bodies = Outputs<typeof responseBodies>;
const fields: Parsers<Fields> = responseFields;
const bodies: Parsers<Bodies> = responseBodies;
type Readers = {
  field: <K extends keyof Fields>(name: K) => Fields[K];
  body: <K extends keyof Bodies>(name: K) => Bodies[K];
};

/** Tests can inspect raw unknown data or request a checked field or body. */
export function readResponse(data: unknown): Readers {
  return {
    field: <K extends keyof Fields>(name: K): Fields[K] => {
      if (!isRecord(data)) throw new TypeError("Expected a response object");
      return fields[name].parse(data[name]);
    },
    body: <K extends keyof Bodies>(name: K): Bodies[K] => bodies[name].parse(data),
  };
}
