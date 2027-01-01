import { CliError } from "./cli-error";
import { EXIT } from "./exit";
/** Signal invalid arguments with the stable usage exit code. */
export class UsageError extends CliError {
  constructor(message: string, hint: string | null = null) {
    super(message, { code: "usage", exit: EXIT.usage, hint });
    this.name = "UsageError";
  }
}
