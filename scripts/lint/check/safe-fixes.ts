/**
 * Rules whose automatic fix was reviewed: the code does the same afterwards for every value, also
 * when a type is wrong or the compiler picked the wrong overload. A person makes the repair for
 * every other rule, so a new rule is never fixed without review.
 *
 * Left out after review, with one example of each kind:
 * - It trusts a type. `typescript/no-confusing-void-expression` throws a result away when the
 *   chosen overload returns nothing and the call does return something, and
 *   `unicorn/explicit-length-check` takes a missing length for a filled list.
 * - It trusts the name of a method. `unicorn/prefer-string-replace-all` also rewrites `replace` on
 *   an object that is not text, and `unicorn/throw-new-error` puts `new` before a plain function.
 * - It uses another value. `eslint/prefer-template` can turn a date or a decimal into other text,
 *   `eslint/object-shorthand` makes a function that can't be called with `new`, and
 *   `unicorn/prefer-node-protocol` loads another module in a browser bundle.
 * - It hides something from the compiler. After `eslint/no-implicit-coercion` turned `!!row` into
 *   `Boolean(row)`, the compiler no longer knows that there is a row.
 */
export const safeFixes: ReadonlySet<string> = new Set([
  "eslint/arrow-body-style",
  "eslint/curly",
  "eslint/no-else-return",
  "eslint/no-extra-boolean-cast",
  "eslint/no-extra-label",
  "eslint/no-unused-labels",
  "eslint/no-useless-computed-key",
  "eslint/no-useless-rename",
  "eslint/one-var",
  "eslint/prefer-const",
  "eslint/prefer-numeric-literals",
  "eslint/unicode-bom",
  "eslint/yoda",
  "import/consistent-type-specifier-style",
  "import/newline-after-import",
  "import/no-duplicates",
  "jsdoc/no-blank-blocks",
  "jsdoc/require-asterisk-prefix",
  "jsdoc/require-hyphen-before-param-description",
  "react/jsx-boolean-value",
  "react/jsx-curly-brace-presence",
  "react/jsx-fragments",
  "react/self-closing-comp",
  "typescript/array-type",
  "typescript/ban-tslint-comment",
  "typescript/consistent-generic-constructors",
  "typescript/consistent-indexed-object-style",
  "typescript/consistent-type-assertions",
  "typescript/consistent-type-imports",
  "typescript/dot-notation",
  "typescript/no-duplicate-type-constituents",
  "typescript/no-extra-non-null-assertion",
  "typescript/no-unnecessary-type-arguments",
  "typescript/no-unnecessary-type-assertion",
  "typescript/no-wrapper-object-types",
  "typescript/prefer-as-const",
  "typescript/prefer-function-type",
  "typescript/prefer-namespace-keyword",
  "typescript/prefer-readonly",
  "typescript/prefer-reduce-type-parameter",
  "typescript/prefer-return-this-type",
  "unicorn/catch-error-name",
  "unicorn/consistent-template-literal-escape",
  "unicorn/empty-brace-spaces",
  "unicorn/escape-case",
  "unicorn/explicit-timer-delay",
  "unicorn/no-hex-escape",
  "unicorn/no-negated-condition",
  "unicorn/no-nested-ternary",
  "unicorn/no-useless-fallback-in-spread",
  "unicorn/no-zero-fractions",
  "unicorn/number-literal-case",
  "unicorn/numeric-separators-style",
  "unicorn/prefer-bigint-literals",
  "unicorn/prefer-set-size",
  "vitest/no-alias-methods",
  "vitest/no-test-prefixes",
  "vitest/prefer-called-times",
]);
