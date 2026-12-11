// FEEL expressions: parse once, evaluate many times, with the results feel-scala 1.21.1 (the FEEL
// engine of Operaton 2.1.5) gives.
import { parser } from '@bpmn-io/lezer-feel';

import { builtinsNamed } from './builtins.ts';
import { Compiler, type Evaluator } from './compile.ts';
import { fromJs } from './convert.ts';
import { EvalState, type Failure, Scope } from './scope.ts';
import { isError, type Val } from './values.ts';

export { NotImplementedError } from './builtins.ts';
export { UnsupportedError } from './compile.ts';
export { fromJs, toJs } from './convert.ts';
export { FeelDate } from './date.ts';
export { Dec } from './decimal.ts';
export type { Failure, FailureType } from './scope.ts';
export { FeelContext, FeelFunction, type Val } from './values.ts';

/** The expression is not valid FEEL. */
export class FeelSyntaxError extends Error {
  override readonly name = 'FeelSyntaxError';
  readonly position: number;
  constructor(message: string, position: number) {
    super(message);
    this.position = position;
  }
}

/**
 * The outcome of an evaluation. `failures` are what feel-scala records without stopping: a
 * missing variable, a value that cannot be compared, a function that failed. Operaton keeps them
 * to itself; here they help explain a `null`. When the expression as a whole fails, Operaton
 * fails the evaluation: `ok` is false.
 */
export type Evaluation =
  { ok: true; value: Val; failures: Failure[] } | { ok: false; error: string; failures: Failure[] };

export interface FeelExpression {
  readonly source: string;
  /** Evaluates with these variables: FEEL values, or plain JavaScript values (see `fromJs`). */
  evaluate(variables?: ReadonlyMap<string, unknown> | Record<string, unknown>): Evaluation;
}

/** Parses and compiles a FEEL expression; throws FeelSyntaxError when it is not valid FEEL. */
export function parseExpression(source: string): FeelExpression {
  const tree = parser.parse(source);
  tree.iterate({
    enter(node) {
      if (node.type.isError) {
        const near = source.slice(node.from, node.from + 20) || 'the end';
        throw new FeelSyntaxError(
          `Invalid FEEL at position ${node.from}, near '${near}'`,
          node.from
        );
      }
    },
  });
  const evaluator: Evaluator = new Compiler(source).compile(tree.topNode);
  return {
    source,
    evaluate(variables = {}) {
      const entries = variables instanceof Map ? [...variables] : Object.entries(variables);
      const state = new EvalState();
      const scope = Scope.root(
        state,
        builtinsNamed,
        new Map(entries.map(([k, v]) => [k, fromJs(v)]))
      );
      const result = evaluator(scope);
      return isError(result)
        ? { ok: false, error: result.message, failures: state.failures }
        : { ok: true, value: result, failures: state.failures };
    },
  };
}
