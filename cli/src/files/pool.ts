/** Runs `fn` over `items` with at most `limit` in flight. Stops at the first failure. */
export async function pool<T>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<void>,
): Promise<void> {
  const pending = items.entries();
  const failures: Error[] = [];
  const worker = async (): Promise<void> => {
    while (failures.length === 0) {
      const entry = pending.next();
      if (entry.done) return;
      const [index, item] = entry.value;
      try {
        await fn(item, index);
      } catch (error) {
        failures.push(error instanceof Error ? error : new Error(String(error), { cause: error }));
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  const [first] = failures;
  if (first) throw first;
}
