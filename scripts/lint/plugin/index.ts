import { clearNames } from "./clear-names.ts";
import { documentedExports } from "./documented-exports.ts";
import { noBooleanFlags } from "./no-boolean-flags.ts";
import { noGlobalState } from "./no-global-state.ts";
import { noHiddenHandlers } from "./no-hidden-handlers.ts";
import { noSwallowedErrors } from "./no-swallowed-errors.ts";
import { oneMainExport } from "./one-main-export.ts";
import { shortNames } from "./short-names.ts";
import { testsBesideCode } from "./tests-beside-code.ts";

const housePlugin = {
  meta: { name: "standard" },
  rules: {
    "clear-names": clearNames,
    "documented-exports": documentedExports,
    "no-boolean-flags": noBooleanFlags,
    "no-global-state": noGlobalState,
    "no-hidden-handlers": noHiddenHandlers,
    "no-swallowed-errors": noSwallowedErrors,
    "one-main-export": oneMainExport,
    "short-names": shortNames,
    "tests-beside-code": testsBesideCode,
  },
};

export default housePlugin;
