import type { Harness } from "./harness";

function textOf(query: unknown): string {
  if (typeof query === "string") return query;
  const text = query !== null && typeof query === "object" && "text" in query ? query.text : "";
  return typeof text === "string" ? text : "";
}

/** Do some work right before the first query that matches, to put two requests in a fixed order. */
export function beforeQuery(
  { env: { DB: db } }: Harness,
  pattern: RegExp,
  work: () => Promise<unknown>,
): void {
  const originalQuery = db.query.bind(db);
  let waiting = true;
  db.query = new Proxy(originalQuery, {
    async apply(target, context, parameters: unknown[]) {
      if (waiting && pattern.test(textOf(parameters[0]))) {
        waiting = false;
        await work();
      }
      const result: unknown = await Reflect.apply(target, context, parameters);
      return result;
    },
  });
}
