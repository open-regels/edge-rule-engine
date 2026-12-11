// FEEL expressions: parse once, evaluate many times, with the results feel-scala 1.21.1 (the FEEL
// engine of Operaton 2.1.5) gives.
import { parser as feelParser, trackVariables } from '@bpmn-io/lezer-feel';

import { builtinsNamed } from './builtins.ts';
import { Compiler, type Evaluator } from './compile.ts';
import { fromJs } from './convert.ts';
import { JavaException } from './decimal.ts';
import { EvalState, type Failure, Scope } from './scope.ts';
import { isError, type Val } from './values.ts';

export { NotImplementedError } from './builtins.ts';
export { UnsupportedError } from './compile.ts';
export { fromJs, toJs } from './convert.ts';
export { FeelDate } from './date.ts';
export { ArithmeticError, Dec, JavaException, javaDoubleString } from './decimal.ts';
export type { Failure, FailureType } from './scope.ts';
export {
  DaysTimeDuration,
  FeelDateTime,
  FeelLocalDateTime,
  FeelLocalTime,
  FeelTime,
  YearsMonthsDuration,
} from './temporal.ts';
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

// feel-scala reads five built-in names that contain a reserved word as function names. The three
// with several words, lezer-feel reads as names once it knows them.
const parser = feelParser.configure({
  contextTracker: trackVariables({
    'get or else': null,
    'date and time': null,
    'years and months duration': null,
  }),
});

const KEYWORDS_BEFORE_OPERAND = new Set(['then', 'else', 'return', 'in', 'satisfies', 'and', 'or']);

/**
 * `and(…)` and `or(…)` where an operand starts are invocations of the built-ins, as feel-scala
 * reads them; elsewhere `and` and `or` are the operators. lezer-feel only knows the operators, so
 * the parser is given the text with such a name replaced by an identifier of the same length.
 * Positions do not change, and the compiler reads names from the original text.
 */
function withFunctionNames(source: string): string {
  let out = '';
  let previous = ''; // the last significant token: a character or a word
  let i = 0;
  while (i < source.length) {
    const c = source[i] as string;
    let end: number;
    if (c === '"' || c === '`') {
      end = i + 1;
      while (end < source.length && source[end] !== c) end += source[end] === '\\' ? 2 : 1;
      end = Math.min(end + 1, source.length);
      previous = c;
    } else if (source.startsWith('//', i)) {
      end = source.indexOf('\n', i);
      if (end < 0) end = source.length;
    } else if (source.startsWith('/*', i)) {
      end = source.indexOf('*/', i + 2);
      end = end < 0 ? source.length : end + 2;
    } else if (/\s/.test(c)) {
      end = i + 1;
    } else if (/[\p{L}_?$]/u.test(c)) {
      const word = /^[\p{L}\p{N}_?$']+/u.exec(source.slice(i))?.[0] ?? c;
      end = i + word.length;
      const operandStarts =
        previous === '' ||
        /^[([{,:=<>!+\-*/]$/.test(previous) ||
        KEYWORDS_BEFORE_OPERAND.has(previous);
      const invoked = /^\s*\(/.test(source.slice(end));
      previous = word;
      if ((word === 'and' || word === 'or') && operandStarts && invoked) {
        out += `ɑ${word.slice(1)}`;
        i = end;
        continue;
      }
    } else {
      end = i + 1;
      previous = c;
    }
    out += source.slice(i, end);
    i = end;
  }
  return out;
}

/** Parses and compiles a FEEL expression; throws FeelSyntaxError when it is not valid FEEL. */
export function parseExpression(source: string): FeelExpression {
  const tree = parser.parse(withFunctionNames(source));
  tree.iterate({
    enter(node) {
      // feel-scala's number literals have no exponent: 1e3 is not FEEL there.
      const exponent =
        node.name === 'NumericLiteral' && /[eE]/.test(source.slice(node.from, node.to));
      if (node.type.isError || exponent) {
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
      let result;
      try {
        result = evaluator(scope);
      } catch (error) {
        // A Java exception inside an operation fails the evaluation, as in Operaton.
        if (!(error instanceof JavaException)) throw error;
        return {
          ok: false,
          error: `failed to evaluate expression '${source}': ${error.message}`,
          failures: state.failures,
        };
      }
      const assertion = state.failures.find((f) => f.type === 'ASSERT_FAILURE');
      if (assertion) {
        return {
          ok: false,
          error: `Assertion failure on evaluate the expression '${source}': ${assertion.message}`,
          failures: state.failures,
        };
      }
      return isError(result)
        ? { ok: false, error: result.message, failures: state.failures }
        : { ok: true, value: result, failures: state.failures };
    },
  };
}
