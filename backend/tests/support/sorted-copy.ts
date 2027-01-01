/** Compare a result with its expected order without changing the observed data. */
export function sortedCopy<T extends string | number>(values: readonly T[]): T[] {
  const copy = [...values];
  copy.sort((left, right) => {
    if (left === right) return 0;
    return left < right ? -1 : 1;
  });
  return copy;
}
