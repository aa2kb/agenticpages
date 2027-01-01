import { basename } from "node:path";

import { isFunctionNode } from "./is-function-node.ts";
import { readIdentifierName } from "./read-identifier-name.ts";
import type { Rule, RuleContext } from "./rule.ts";
import type { SyntaxNode } from "./syntax-node.ts";

const bareVerbs =
  "add|apply|build|calc|calculate|change|check|compute|convert|create|delete|do|edit|execute|fetch|find|format|generate|get|handle|handler|helper|init|list|load|make|manage|parse|perform|post|process|put|read|remove|render|run|save|send|set|setup|sync|transform|update|util|validate|wrap|write";
const vagueFunction = new RegExp(
  `^(?:${bareVerbs})(?:Data|Everything|Info|It|Misc|Obj|Object|Stuff|Thing|Things)?\\d*$`,
  "u",
);
const vagueVariable = /^(?:arr|bar|baz|foo|misc|obj|retval|stuff|temp|thing|things|tmp|val)\d*$/u;
const vagueFile =
  /^(?:common|functions|general|helper|helpers|misc|other|shared|stuff|temp|tmp|util|utils)$/u;

function refuseVagueFile(context: RuleContext, program: SyntaxNode): void {
  const [file = ""] = basename(context.filename).split(".");
  if (!vagueFile.test(file)) return;
  const message = `File \`${file}\` has a vague name. Name it after the one thing it does.`;
  context.report({ message, node: program });
}

function refuseVagueFunction(context: RuleContext, declaration: SyntaxNode): void {
  const name = readIdentifierName(declaration.id);
  if (name === undefined || !vagueFunction.test(name)) return;
  const message = `Function \`${name}\` has a vague name. Say what it works on, such as getWorkspaceById.`;
  context.report({ message, node: declaration });
}

function refuseVagueVariable(context: RuleContext, declarator: SyntaxNode): void {
  const name = readIdentifierName(declarator.id);
  if (name === undefined || !vagueVariable.test(name)) return;
  context.report({
    message: `Variable \`${name}\` has a vague name. Say what it holds.`,
    node: declarator,
  });
}

/** Refuses names that do not say what a function, variable or file is for. */
export const clearNames: Rule = {
  create: (context) => ({
    FunctionDeclaration(node): void {
      refuseVagueFunction(context, node);
    },
    Program(node): void {
      refuseVagueFile(context, node);
    },
    VariableDeclarator(node): void {
      if (isFunctionNode(node.init)) refuseVagueFunction(context, node);
      else refuseVagueVariable(context, node);
    },
  }),
};
