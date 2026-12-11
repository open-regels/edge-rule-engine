// FEEL expressions: parse once, evaluate many times, with the results feel-scala 1.21.1 (the FEEL
// engine of Operaton 2.1.5) gives.
import { parser as feelParser, trackVariables } from '@bpmn-io/lezer-feel';
import type { SyntaxNode } from '@lezer/common';

import { builtinsNamed } from './builtins.ts';
import { Compiler, type Evaluator } from './compile.ts';
import { fromJs } from './convert.ts';
import { JavaException } from './decimal.ts';
import { EvalState, type Failure, Scope } from './scope.ts';
import { isContext, isError, isList, isRange, show, type Val } from './values.ts';

export { NotImplementedError } from './builtins.ts';
export { UnsupportedError } from './compile.ts';
export { fromJs, toJs } from './convert.ts';
export { FeelDate } from './date.ts';
export { FeelRange, type RangeBoundary } from './range.ts';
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

type Variables = ReadonlyMap<string, unknown> | Record<string, unknown>;

export interface FeelExpression {
  readonly source: string;
  /** Evaluates with these variables: FEEL values, or plain JavaScript values (see `fromJs`). */
  evaluate(variables?: Variables): Evaluation;
}

/** Unary tests, as in a decision table's input entry: `< 10`, `[1..5]`, `"a", "b"`, `-`. */
export interface FeelUnaryTests {
  readonly source: string;
  /**
   * Tests the input value, which the tests see as `cellInput` and, in an expression that uses
   * it, as `?`. The value is true when a test is met; null when a test cannot decide.
   */
  evaluate(input: unknown, variables?: Variables): Evaluation;
  /**
   * Tests with these variables only, as a decision table evaluates an input entry: the input
   * value is the variable that `inputVariableName` names, else `cellInput`.
   */
  evaluateIn(variables: Variables): Evaluation;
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
const unaryTestsParser = parser.configure({ top: 'UnaryTests' });

const KEYWORDS_BEFORE_OPERAND = new Set(['then', 'else', 'return', 'in', 'satisfies', 'and', 'or']);

/**
 * `and(…)` and `or(…)` where an operand starts are invocations of the built-ins, as feel-scala
 * reads them; elsewhere `and` and `or` are the operators. lezer-feel only knows the operators, and
 * reads no escaped names (`a b`). So the parser is given the text with such a name replaced by an
 * identifier of the same length. Positions do not change, and the compiler reads names from the
 * original text.
 */
function withFunctionNames(source: string): string {
  let out = '';
  let previous = ''; // the last significant token: a character or a word
  let i = 0;
  while (i < source.length) {
    const c = source[i] as string;
    let end: number;
    if (c === '`' && source.indexOf('`', i + 1) > i + 1) {
      // An escaped name (`a b`): lezer-feel has none, so it gets a plain name of the same length.
      end = source.indexOf('`', i + 1) + 1;
      out += 'ɐ'.repeat(end - i);
      previous = 'ɐ';
      i = end;
      continue;
    } else if (c === '"') {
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

/** feel-scala's reservedWord: words that are no name (unless escaped: `null`). */
const RESERVED_WORDS = new Set([
  'null',
  'true',
  'false',
  'function',
  'in',
  'return',
  'then',
  'else',
  'satisfies',
  'and',
  'or',
]);
// A context key may be a reserved word: feel-scala reads keys of any symbols.
const NAMES = new Set(['VariableName', 'PathName', 'ParameterName']);

/** feel-scala's specialTypeName: the type names with spaces. */
const SPECIAL_TYPE_NAMES = new Set([
  'years and months duration',
  'days and time duration',
  'date and time',
  'function',
]);

/** `function` as a type name: lezer-feel expects a signature after it, which feel-scala refuses. */
function isBareFunctionType(node: SyntaxNode): boolean {
  if (node.name !== 'FunctionType') return false;
  const children: string[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling) children.push(child.name);
  return children[0] === 'function' && children.slice(1).every((name) => name === '⚠');
}

/** A name, or names joined by dots (feel-scala's qualifiedName). */
function isQualifiedName(node: SyntaxNode): boolean {
  if (node.name === 'VariableName') return true;
  if (node.name !== 'PathExpression') return false;
  const target = node.firstChild;
  return target !== null && isQualifiedName(target);
}

// feel-scala reads the operands of these at its arithmetic level (expLvl4): parentheses aside,
// an operand there cannot be a comparison, a unary test, `and`, `or`, `instance of`, `if`,
// `for`, `some` or `every`.
const ARITHMETIC_OPERANDS = new Set([
  'ArithmeticExpression',
  'Comparison',
  'SimplePositiveUnaryTest',
  'Interval',
]);
const BELOW_ARITHMETIC = new Set([
  'Comparison',
  'SimplePositiveUnaryTest',
  'Conjunction',
  'Disjunction',
  'InstanceOfExpression',
  'IfExpression',
  'ForExpression',
  'QuantifiedExpression',
]);

/**
 * What lezer-feel accepts and feel-scala's grammar does not: a variable named with spaces
 * (`Years of Service`), an operand above the arithmetic level
 * (`1 < 2 = true`, `x in [1..5] = true`, `1 + if a then 1 else 2`), invoking anything but a
 * (qualified) name (`(function(x) x)(1)`), and lezer-feel's own type names.
 */
function feelScalaAccepts(node: SyntaxNode, source: string): boolean {
  // A reserved word is no name, except of a function: `and(…)`, `or(…)`.
  const invoked =
    node.parent?.name === 'FunctionInvocation' && node.parent.firstChild?.from === node.from;
  // The variable of `for`, `some` and `every` is a name as a variable is.
  const iterated = node.name === 'Name' && node.parent?.name === 'InExpression';
  if ((NAMES.has(node.name) || iterated) && !invoked) {
    const name = source.slice(node.from, node.to).trim();
    if (RESERVED_WORDS.has(name)) return false;
    // A name with spaces is a function's, a context key or a parameter: a variable or a path
    // has one word, is escaped (`a b`), or is `time offset` (feel-scala's valueProperty).
    if (
      node.name !== 'ParameterName' &&
      !name.startsWith('`') &&
      !inType(node) &&
      /\s/.test(name) &&
      name.replace(/\s+/g, ' ') !== 'time offset'
    ) {
      return false;
    }
  }
  if (ARITHMETIC_OPERANDS.has(node.name)) {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      // `2 * 3 instance of number`: lezer-feel makes the last operand an instance of; the
      // compiler reads it as feel-scala does, `(2 * 3) instance of number`.
      const trailingInstanceOf =
        node.name === 'ArithmeticExpression' &&
        child.name === 'InstanceOfExpression' &&
        child.nextSibling === null;
      if (BELOW_ARITHMETIC.has(child.name) && !trailingInstanceOf) return false;
    }
  }
  // feel-scala's type names: a (qualified) name, or one of four special names. lezer-feel's
  // list<…>, context<…> and function<…> types are not FEEL there.
  if (node.name === 'Type') {
    const type = node.firstChild;
    if (type?.name === 'FunctionType') return isBareFunctionType(type);
    if (!type) return false;
    const text = source.slice(type.from, type.to).trim().replace(/\s+/g, ' ');
    if (type.name === 'SpecialType' || SPECIAL_TYPE_NAMES.has(text)) return true;
    // Otherwise names joined by dots, none with a space: `date time` is no type name there.
    return type.name === 'QualifiedName' && !/\s/.test(text);
  }
  if (node.name === 'FunctionInvocation') {
    const callee = node.firstChild;
    return callee !== null && isQualifiedName(callee);
  }
  return true;
}

/** Whether a node is part of a type name, which `Type` checks as a whole. */
function inType(node: SyntaxNode): boolean {
  for (let at = node.parent; at; at = at.parent) if (at.name === 'Type') return true;
  return false;
}

/** Parses `source`; throws FeelSyntaxError when it is not valid FEEL. */
function compileSource(source: string, top: typeof parser): Evaluator {
  const tree = top.parse(withFunctionNames(source));
  tree.iterate({
    enter(node) {
      // feel-scala's number literals have no exponent: 1e3 is not FEEL there.
      const exponent =
        node.name === 'NumericLiteral' && /[eE]/.test(source.slice(node.from, node.to));
      const inBareFunctionType =
        node.type.isError && node.node.parent !== null && isBareFunctionType(node.node.parent);
      if (
        (node.type.isError && !inBareFunctionType) ||
        exponent ||
        !feelScalaAccepts(node.node, source)
      ) {
        const near = source.slice(node.from, node.from + 20) || 'the end';
        throw new FeelSyntaxError(
          `Invalid FEEL at position ${node.from}, near '${near}'`,
          node.from
        );
      }
    },
  });
  return new Compiler(source).compile(tree.topNode);
}

function entriesOf(variables: Variables): [string, unknown][] {
  return variables instanceof Map ? [...variables] : Object.entries(variables);
}

/** A range in the result, which feel-scala's value mapper cannot hand to Java. */
function rangeIn(value: Val): Val | undefined {
  if (isRange(value)) return value;
  if (isList(value)) return value.map(rangeIn).find((v) => v !== undefined);
  if (isContext(value))
    return [...value.entries.values()].map(rangeIn).find((v) => v !== undefined);
  return undefined;
}

/** Runs a compiled expression, as FeelEngine does: a Java exception or an assertion fails it. */
function run(source: string, evaluator: Evaluator, variables: [string, unknown][]): Evaluation {
  const state = new EvalState();
  const scope = Scope.root(
    state,
    builtinsNamed,
    new Map(variables.map(([k, v]) => [k, fromJs(v)]))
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
  if (isError(result)) return { ok: false, error: result.message, failures: state.failures };
  // FeelEngine unpacks the result for Java: a range there is an IllegalArgumentException.
  const range = rangeIn(result);
  if (range !== undefined) {
    return {
      ok: false,
      error: `failed to evaluate expression '${source}': no value mapper found for '${show(range)}'`,
      failures: state.failures,
    };
  }
  return { ok: true, value: result, failures: state.failures };
}

/** Parses and compiles a FEEL expression; throws FeelSyntaxError when it is not valid FEEL. */
export function parseExpression(source: string): FeelExpression {
  const evaluator = compileSource(source, parser);
  return {
    source,
    evaluate: (variables = {}) => run(source, evaluator, entriesOf(variables)),
  };
}

/** Parses and compiles FEEL unary tests; throws FeelSyntaxError when they are not valid FEEL. */
export function parseUnaryTests(source: string): FeelUnaryTests {
  const evaluator = compileSource(source, unaryTestsParser);
  return {
    source,
    evaluate: (input, variables = {}) =>
      run(source, evaluator, [...entriesOf(variables), ['cellInput', input]]),
    evaluateIn: (variables) => run(source, evaluator, entriesOf(variables)),
  };
}
