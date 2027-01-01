const minimumJitter = 0.75;
/** Exponential backoff with jitter: 0.5 s, 1 s, 2 s, 4 s, each between 75% and 125%. */
export const backoff = (attempt: number, random = Math.random): number =>
  Math.round(500 * 2 ** attempt * (minimumJitter + random() / 2));
