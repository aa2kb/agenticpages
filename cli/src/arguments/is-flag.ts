/** A negative number or a single dash is a value, not an option. */
export const isFlagToken = (token: string): boolean =>
  token.startsWith("-") && token !== "-" && !/^-\d/.test(token);
