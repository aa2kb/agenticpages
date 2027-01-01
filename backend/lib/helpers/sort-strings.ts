/** Copy labels or paths in the same UTF-16 order as JavaScript's default string sort. */
export function sortStrings(values: Iterable<string>): string[] {
  const result = [...values];
  result.sort((left, right) => {
    if (left === right) return 0;
    return left < right ? -1 : 1;
  });
  return result;
}
