// Compiles a FEEL expression, parsed by @bpmn-io/lezer-feel, into a closure that evaluates it as
// feel-scala 1.21.1 does (impl/interpreter/FeelInterpreter.scala). Each case below names the
// feel-scala case it reproduces. No JavaScript source is generated: the engine must run under a
// strict Content Security Policy.
import type { SyntaxNode } from '@lezer/common';

import { FeelDate } from './date.ts';
import { Dec, isDec, JavaException } from './decimal.ts';
import { UnsupportedError } from './errors.ts';
import type { FailureType, Scope } from './scope.ts';
import {
  DaysTimeDuration,
  FeelLocalDateTime,
  FeelLocalTime,
  isOffsetDateTime,
  isOffsetTime,
  isYearMonthDuration,
  parseDateTimeWithZone,
  parseDuration,
  parseLocalDateTime,
  parseLocalTime,
  parsePeriod,
  parseTemporalLiteral,
  parseTime,
  YearsMonthsDuration,
} from './temporal.ts';
import { zoneId } from './zones.ts';
import {
  compareValues,
  FatalError,
  FeelContext,
  FeelError,
  feelEquals,
  FeelFunction,
  isComparable,
  isContext,
  isDate,
  isDateTime,
  isDaysTime,
  isError,
  isFunction,
  isList,
  isLocalDateTime,
  isLocalTime,
  isTemporal,
  isTime,
  isYearsMonths,
  type Result,
  sameType,
  sameValue,
  show,
  typeName,
  type Val,
} from './values.ts';
import { FeelRange } from './range.ts';

export type Evaluator = (scope: Scope) => Result;

/** An expression uses FEEL this engine does not support (yet). */
export { UnsupportedError } from './errors.ts';

// ======== helpers, as feel-scala's ========

function fail(scope: Scope, type: FailureType, message: string): FeelError {
  scope.state.fail(type, message);
  return new FeelError(message);
}

/** withValOrNull: an error becomes null; a fatal error (`?` without an input value) passes. */
const orNull = (value: Result): Result => (isError(value) && !isFatal(value) ? null : value);

function isFatal(value: Result): value is FatalError {
  return value instanceof FatalError;
}

/** A value, or an error, as feel-scala prints it in a failure message. */
const showResult = (value: Result): string =>
  isError(value) ? `error("${value.message}")` : show(value);

// ======== unary tests ========

/** The name of the input value a unary test reads: `inputVariableName`, else `cellInput`. */
function inputVariableName(scope: Scope): string {
  const name = scope.variable('inputVariableName');
  return typeof name === 'string' ? name : 'cellInput';
}

/** getImplicitInputValue: the input value, or null and a failure. */
function implicitInput(scope: Scope): Val {
  const value = scope.variable(inputVariableName(scope));
  if (value !== undefined) return value;
  scope.state.fail('NO_VARIABLE_FOUND', 'No input value found.');
  return null;
}

/**
 * UnaryTestExpression: an expression as a test of the input value. It is met when it is true,
 * when it equals the input, or when it is a list that contains the input. An expression that
 * uses `?` is evaluated again with `?` bound to the input, and must then be a boolean.
 */
function unaryTestExpression(expression: Evaluator): Evaluator {
  return (scope) => {
    const input = implicitInput(scope);
    const value = expression(scope);
    if (isFatal(value)) {
      const retried = expression(scope.withVariable('?', input));
      return typeof retried === 'boolean' ? retried : null;
    }
    if (value === true) return true;
    if (isList(value) && value.some((item) => sameValue(item, input))) return true;
    const equal = checkEquality(scope, input, value);
    if (equal === true) return true;
    if (value === false || isList(value)) return false;
    return equal === null ? null : false;
  };
}

/** isValidRange: the bounds are numbers, or temporal values of one type. */
const isValidRange = (x: Val, y: Val): boolean =>
  (isDec(x) && isDec(y)) || (isTemporal(x) && sameType(x, y));

/** isInRange, for InputInRange: unaryOpDual with both bounds. */
function inRange(
  scope: Scope,
  input: Val,
  bounds: { start: Result; end: Result; startClosed: boolean; endClosed: boolean }
): Result {
  const { start, end } = bounds;
  const comparable = [input, start, end].every((v) => !isError(v) && isComparable(v));
  if (!comparable || !sameType(input, start as Val) || !sameType(input, end as Val)) {
    scope.state.fail(
      'NOT_COMPARABLE',
      `Can't compare '${show(input)}' with '${showResult(start)}' and '${showResult(end)}'`
    );
    return null;
  }
  const fromStart = compareValues(input, start as Val);
  const toEnd = compareValues(input, end as Val);
  return (
    (bounds.startClosed ? fromStart >= 0 : fromStart > 0) &&
    (bounds.endClosed ? toEnd <= 0 : toEnd < 0)
  );
}

/** withValues: the first error of the two, or `f` of both values. */
function withValues(x: Result, y: Result, f: (x: Val, y: Val) => Result): Result {
  if (isError(x)) return x;
  if (isError(y)) return y;
  return f(x, y);
}

function expected(scope: Scope, type: string, value: Result): FeelError {
  return fail(scope, 'INVALID_TYPE', `Expected ${type} but found '${show(value)}'`);
}

function withNumber(scope: Scope, x: Result, f: (x: Dec) => Result): Result {
  if (isError(x)) return x;
  return isDec(x) ? f(x) : expected(scope, 'number', x);
}

/** withBoolean: the boolean, or an INVALID_TYPE failure. */
function asBoolean(scope: Scope, x: Result): boolean | FeelError {
  if (isError(x)) return x;
  return typeof x === 'boolean' ? x : expected(scope, 'boolean', x);
}

/** checkEquality */
function checkEquality(scope: Scope, x: Result, y: Result): Result {
  return withValues(x, y, (a, b) => {
    const equal = feelEquals(a, b);
    if (equal instanceof FeelError) {
      scope.state.fail('NOT_COMPARABLE', `Can't compare '${show(a)}' with '${show(b)}'`);
      return null;
    }
    return equal;
  });
}

/** dualOp: an order comparison, null for values that cannot be compared. */
function dualOp(scope: Scope, x: Result, y: Result, test: (order: number) => boolean): Result {
  return withValues(x, y, (a, b) => {
    if (!isComparable(a) || !isComparable(b) || !sameType(a, b)) {
      scope.state.fail('NOT_COMPARABLE', `Can't compare '${show(a)}' with '${show(b)}'`);
      return null;
    }
    return test(compareValues(a, b));
  });
}

/** atLeastOneValue / allValues: FEEL's three-valued `or` and `and`, evaluated lazily. */
function junction(scope: Scope, items: (() => Result)[], decisive: boolean): Result {
  let acc: Result = !decisive;
  for (const item of items) {
    if (acc === decisive) return decisive;
    const value = item();
    if (isFatal(value)) return value;
    if (acc === null) {
      acc = value === decisive ? decisive : null;
    } else {
      const met = asBoolean(scope, value);
      acc = isError(met) ? null : met;
    }
  }
  return acc;
}

/** path: a context entry, a property of a value, or the path of every list item. */
function path(scope: Scope, value: Val, key: string): Val {
  if (isContext(value)) {
    const entry = value.get(key);
    if (entry !== undefined) return entry;
    const keys = [...value.entries.keys()];
    const detail =
      keys.length === 0
        ? 'The context is empty'
        : `Available keys: ${keys.map((k) => `'${k}'`).join(', ')}`;
    scope.state.fail(
      'NO_CONTEXT_ENTRY_FOUND',
      `No context entry found with key '${key}'. ${detail}`
    );
    return null;
  }
  if (isList(value)) return value.map((item) => path(scope, item, key));
  if (value === null) {
    scope.state.fail(
      'NO_CONTEXT_ENTRY_FOUND',
      `No context entry found with key '${key}'. The context is null`
    );
    return null;
  }
  const properties = propertiesOf(value);
  if (properties.has(key)) return properties.get(key) as Val;
  const names = [...properties.keys()].map((k) => `'${k}'`).join(', ');
  scope.state.fail(
    'NO_PROPERTY_FOUND',
    `No property found with name '${key}' of value '${show(value)}'. Available properties: ${names}`
  );
  return null;
}

const num = (n: number | bigint) => new Dec(typeof n === 'bigint' ? n : BigInt(n));

function dateProperties(date: FeelDate): [string, Val][] {
  return [
    ['year', num(date.year)],
    ['month', num(date.month)],
    ['day', num(date.day)],
    ['weekday', num(date.weekday)],
  ];
}

function timeProperties(time: FeelLocalTime): [string, Val][] {
  return [
    ['hour', num(time.hour)],
    ['minute', num(time.minute)],
    ['second', num(time.second)],
  ];
}

/** The properties of a value (Val.properties), in the order feel-scala names them. */
function propertiesOf(value: Val): Map<string, Val> {
  if (isDate(value)) return new Map(dateProperties(value));
  if (isLocalTime(value)) {
    return new Map([...timeProperties(value), ['time offset', null], ['timezone', null]]);
  }
  if (isTime(value)) {
    return new Map([
      ...timeProperties(value.local),
      ['time offset', DaysTimeDuration.ofSeconds(value.offset)],
      ['timezone', value.zone ? zoneId(value.zone) : null],
    ]);
  }
  if (isLocalDateTime(value)) {
    return new Map([
      ...dateProperties(value.date),
      ...timeProperties(value.time),
      ['time offset', null],
      ['timezone', null],
    ]);
  }
  if (isDateTime(value)) {
    return new Map([
      ...dateProperties(value.local.date),
      ...timeProperties(value.local.time),
      ['time offset', DaysTimeDuration.ofSeconds(value.offset)],
      ['timezone', value.hasZone ? zoneId(value.zone) : null],
    ]);
  }
  if (isYearsMonths(value)) {
    return new Map([
      ['years', num(value.years)],
      ['months', num(value.months)],
    ]);
  }
  if (isDaysTime(value)) {
    const { days, hours, minutes, seconds } = value.parts;
    return new Map([
      ['days', num(days)],
      ['hours', num(hours)],
      ['minutes', num(minutes)],
      ['seconds', num(seconds)],
    ]);
  }
  return new Map();
}

/** filterList by index: 1-based, negative from the end, null outside the list. */
function itemAt(list: Val[], index: Dec): Val {
  const i = index.gt(0) ? index.minus(1) : index.plus(list.length);
  if (i.lt(0) || i.gte(list.length)) return null;
  return list[i.trunc().toNumber()] as Val;
}

/** filterList by a filter evaluated per item; the first item decides whether it is an index. */
function filterItems(list: Val[], filter: (item: Val) => Result): Result {
  const [head, ...tail] = list;
  if (head === undefined) return [];
  const first = filter(head);
  if (isError(first)) return first;
  if (isDec(first)) return itemAt(list, first);
  const kept = tail.filter((item) => filter(item) === true);
  return first === true ? [head, ...kept] : kept;
}

/** filterContext: `item`, and the entries of an item that is a context. */
function filterScope(scope: Scope, item: Val): Scope {
  const withItem = scope.withVariable('item', item);
  return isContext(item) ? contextScope(withItem, item) : withItem;
}

/** A scope with a context's entries as variables and its functions as functions. */
function contextScope(scope: Scope, context: FeelContext): Scope {
  let inner = scope.withVariables(context.entries);
  for (const [name, fns] of context.functions) {
    for (const fn of fns) inner = inner.withFunction(name, fn);
  }
  return inner;
}

/** EvalContext.function: the first function whose parameters fit the invocation. */
function findFunction(
  candidates: readonly FeelFunction[],
  args: { count: number } | { names: string[] }
): FeelFunction | undefined {
  if ('count' in args) {
    return candidates.find(
      (f) => f.params.length === args.count || (f.params.length < args.count && f.hasVarArgs)
    );
  }
  return candidates.find((f) => args.names.every((n) => f.params.includes(n)));
}

type Arguments =
  { kind: 'positional'; values: Evaluator[] } | { kind: 'named'; values: Map<string, Evaluator> };

/** invokeFunction: evaluates the arguments as the function's parameters ask, then invokes it. */
function invokeFunction(scope: Scope, fn: FeelFunction, args: Arguments): Result {
  let values: Result[];
  if (args.kind === 'positional') {
    if (fn.hasVarArgs && fn.params.length > 0) {
      const fixed = fn.params.length - 1;
      const first = args.values.slice(0, fixed).map((a) => a(scope));
      const rest = args.values.slice(fixed).map((a) => a(scope));
      const [only] = rest;
      const varArgs: Result =
        rest.length === 1 && fixed === 0 && isList(only as Result)
          ? (only as Val[])
          : (rest as Val[]);
      values = [...first, varArgs];
    } else {
      values = args.values.map((a) => a(scope));
    }
  } else {
    values = fn.params.map((p) => args.values.get(p)?.(scope) ?? null);
  }
  const error = values.find(isError);
  if (error) return error;
  return fn.invoke(values as Val[]);
}

/** FunctionInvocation's handling of the result: a failure becomes null. */
function invocationResult(scope: Scope, name: string, result: Result): Result {
  if (isFatal(result)) return result;
  // A function named assert that fails records an assertion failure, which fails the whole
  // evaluation once it ends (FeelEngine.containsAssertionError).
  if (isError(result) && name === 'assert') {
    scope.state.fail('ASSERT_FAILURE', result.message);
    return null;
  }
  if (isError(result)) {
    scope.state.fail(
      'FUNCTION_INVOCATION_FAILURE',
      `Failed to invoke function '${name}': ${result.message}`
    );
    return null;
  }
  return result;
}

function argumentShape(args: Arguments): { count: number } | { names: string[] } {
  return args.kind === 'positional'
    ? { count: args.values.length }
    : { names: [...args.values.keys()] };
}

function noFunction(scope: Scope, name: string, args: Arguments): null {
  const message =
    args.kind === 'positional'
      ? `No function found with name '${name}' and ${args.values.length} parameters`
      : `No function found with name '${name}' and parameters: ${[...args.values.keys()].join(',')}`;
  scope.state.fail('NO_FUNCTION_FOUND', message);
  return null;
}

/** translateEscapes, exactly as feel-scala's parser: `\u` escapes are left as they are. */
export function translateEscapes(input: string): string {
  return input
    .replace(/(?<!\\)\\n/g, '\n')
    .replace(/(?<!\\)\\r/g, '\r')
    .replace(/(?<!\\)\\t/g, '\t')
    .replace(/(?<!\\)\\b/g, '\b')
    .replace(/(?<!\\)\\f/g, '\f')
    .replace(/(?<!\\)\\'/g, "'")
    .replace(/(?<!\\)\\"/g, '"')
    .replace(/\\\\/g, '\\');
}

// ======== the compiler ========

// Punctuation, and comments, which lezer-feel keeps in the tree.
const PUNCTUATION = new Set([
  '(',
  ')',
  '[',
  ']',
  '{',
  '}',
  '.',
  '..',
  ',',
  ':',
  'BlockComment',
  'LineComment',
]);
// Keyword tokens; `null` is a literal, not a keyword.
const KEYWORDS = new Set([
  'if',
  'then',
  'else',
  'for',
  'in',
  'return',
  'some',
  'every',
  'satisfies',
  'function',
  'and',
  'or',
  'between',
  'instance',
  'of',
  'external',
  'not',
]);

export class Compiler {
  private readonly source: string;

  constructor(source: string) {
    this.source = source;
  }

  private text(node: SyntaxNode): string {
    return this.source.slice(node.from, node.to);
  }

  /** A name as FEEL reads it: its parts separated by single spaces (`round half up`). */
  private name(node: SyntaxNode): string {
    const text = this.text(node).trim();
    // An escaped name (`a b`, `a+b`) is the text between its backticks.
    if (/^`[^`]+`$/.test(text)) return text.slice(1, -1).replace(/\s+/g, ' ');
    return text.replace(/\s+/g, ' ');
  }

  /** The children that carry meaning: no punctuation, no keywords. */
  private parts(node: SyntaxNode): SyntaxNode[] {
    const result: SyntaxNode[] = [];
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (PUNCTUATION.has(child.name) || KEYWORDS.has(child.name)) continue;
      result.push(child);
    }
    return result;
  }

  private child(node: SyntaxNode, name: string): SyntaxNode {
    const found = node.getChild(name);
    if (!found) throw this.unsupported(node, `a ${node.name} without ${name}`);
    return found;
  }

  private unsupported(node: SyntaxNode, what?: string): UnsupportedError {
    return new UnsupportedError(
      `Unsupported FEEL at ${node.from}: ${what ?? node.name} ('${this.text(node).slice(0, 60)}')`
    );
  }

  compile(node: SyntaxNode): Evaluator {
    switch (node.name) {
      case 'Expression':
      case 'ParenthesizedExpression':
      case 'FunctionBody': {
        const [inner] = this.parts(node);
        if (!inner) throw this.unsupported(node);
        return this.compile(inner);
      }

      // literals
      case 'NumericLiteral': {
        const value = new Dec(this.text(node));
        return () => value;
      }
      case 'StringLiteral': {
        const value = translateEscapes(this.text(node).slice(1, -1));
        return () => value;
      }
      case 'BooleanLiteral': {
        const value = this.text(node) === 'true';
        return () => value;
      }
      case 'null':
        return () => null;
      case 'List':
        return this.list(node);
      case 'Context':
        return this.context(node);

      // names and paths
      case 'VariableName':
        return this.variable(node);
      case 'PathExpression':
        return this.pathExpression(node);
      case 'FilterExpression':
        return this.filter(node);

      // operators
      case 'ArithmeticExpression':
        return this.arithmetic(node);
      case 'Comparison':
        return this.comparison(node);
      case 'InstanceOfExpression':
        return this.instanceOf(node);
      case 'Conjunction':
      case 'Disjunction': {
        const [left, right] = this.parts(node).map((n) => this.compile(n)) as [
          Evaluator,
          Evaluator,
        ];
        const decisive = node.name === 'Disjunction';
        return (scope) => junction(scope, [() => left(scope), () => right(scope)], decisive);
      }

      // control structures
      case 'IfExpression':
        return this.ifExpression(node);
      case 'ForExpression':
        return this.forExpression(node);
      case 'QuantifiedExpression':
        return this.quantified(node);

      // functions
      case 'FunctionInvocation':
        return this.invocation(node);
      case 'DateTimeLiteral':
        return this.dateTimeLiteral(node);
      case 'FunctionDefinition':
        return this.functionDefinition(node);

      // unary tests
      case '?':
        return (scope) => {
          const input = scope.variable('?');
          if (input !== undefined) return input;
          return new FatalError(
            "No input value available. '?' can only be used inside an unary-test expression."
          );
        };
      case 'SimplePositiveUnaryTest':
        return this.simpleTest(node);
      case 'UnaryTests':
        return this.unaryTests(node);

      default:
        throw this.unsupported(node);
    }
  }

  // Between: `x >= a and x <= b`, with x evaluated for each comparison.
  private between(node: SyntaxNode): Evaluator {
    const [valueNode, lowNode, highNode] = this.parts(node);
    if (!valueNode || !lowNode || !highNode) throw this.unsupported(node);
    const [value, low, high] = [valueNode, lowNode, highNode].map((n) => this.compile(n)) as [
      Evaluator,
      Evaluator,
      Evaluator,
    ];
    return (scope) =>
      junction(
        scope,
        [
          () => dualOp(scope, value(scope), low(scope), (o) => o >= 0),
          () => dualOp(scope, value(scope), high(scope), (o) => o <= 0),
        ],
        false
      );
  }

  // In: the value, bound as the input of the tests.
  private inTest(node: SyntaxNode): Evaluator {
    const [valueNode, testNode] = this.parts(node);
    if (!valueNode || !testNode) throw this.unsupported(node);
    const value = this.compile(valueNode);
    const test = this.inOperand(testNode);
    return (scope) => {
      const input = value(scope);
      if (isError(input)) return input;
      return test(scope.withVariable(inputVariableName(scope), input));
    };
  }

  /** After `in`, tests in parentheses are a list of tests: lezer-feel reads `(> 1)` as an expression. */
  private inOperand(node: SyntaxNode): Evaluator {
    if (node.name === 'PositiveUnaryTests') return this.positiveTests(node);
    const [inner] = this.parts(node);
    if (node.name === 'PositiveUnaryTest' && inner?.name === 'ParenthesizedExpression') {
      const [test] = this.parts(inner);
      if (test) return this.positiveTest(test);
    }
    return this.positiveTest(inner ?? node);
  }

  // UnaryTests: `-`, `not(tests)`, or tests.
  private unaryTests(node: SyntaxNode): Evaluator {
    if (node.getChild('Wildcard')) return () => true;
    const tests = this.positiveTests(this.child(node, 'PositiveUnaryTests'));
    if (!node.getChild('not')) return tests;
    return (scope) => {
      const value = tests(scope);
      if (isFatal(value)) return value;
      const met = asBoolean(scope, value);
      return isError(met) ? null : !met;
    };
  }

  // PositiveUnaryTests: AtLeastOne of several tests.
  private positiveTests(node: SyntaxNode): Evaluator {
    const tests = node
      .getChildren('PositiveUnaryTest')
      .map((test) => this.positiveTest(this.parts(test)[0] ?? test));
    if (tests.length === 1) return tests[0] as Evaluator;
    return (scope) =>
      junction(
        scope,
        tests.map((test) => () => test(scope)),
        true
      );
  }

  /**
   * PositiveUnaryTest: a boolean on its own at the end of the text is InputEqualTo; a comparison
   * or an interval tests the input; any other expression is a UnaryTestExpression.
   */
  private positiveTest(node: SyntaxNode): Evaluator {
    if (node.name === 'BooleanLiteral' && this.source.slice(node.to).trim() === '') {
      const value = this.compile(node);
      return (scope) => checkEquality(scope, implicitInput(scope), value(scope));
    }
    if (node.name === 'SimplePositiveUnaryTest') return this.simpleTest(node);
    return unaryTestExpression(this.compile(node));
  }

  // InputLessThan … InputGreaterOrEqual, InputInRange: the input against an endpoint or interval.
  private simpleTest(node: SyntaxNode): Evaluator {
    const interval = node.getChild('Interval');
    if (interval) {
      const { start, end, startClosed, endClosed } = this.interval(interval);
      return (scope) =>
        inRange(scope, implicitInput(scope), {
          start: start(scope),
          end: end(scope),
          startClosed,
          endClosed,
        });
    }
    const op = this.child(node, 'CompareOp');
    const [, endpointNode] = this.parts(node);
    if (!endpointNode) throw this.unsupported(node);
    const endpoint = this.compile(endpointNode);
    const test = {
      '<': (o: number) => o < 0,
      '<=': (o: number) => o <= 0,
      '>': (o: number) => o > 0,
      '>=': (o: number) => o >= 0,
    }[this.text(op)];
    if (!test) throw this.unsupported(op, `the unary test ${this.text(op)}`);
    return (scope) => dualOp(scope, implicitInput(scope), endpoint(scope), test);
  }

  private interval(node: SyntaxNode) {
    const [startNode, endNode] = this.parts(node);
    if (!startNode || !endNode) throw this.unsupported(node);
    return {
      start: this.compile(startNode),
      end: this.compile(endNode),
      startClosed: node.firstChild?.name === '[',
      endClosed: node.lastChild?.name === ']',
    };
  }

  /** A function argument: an interval there is a range value (ConstRange). */
  private argument(node: SyntaxNode): Evaluator {
    const interval = node.name === 'SimplePositiveUnaryTest' ? node.getChild('Interval') : null;
    if (!interval) return this.compile(node);
    const { start, end, startClosed, endClosed } = this.interval(interval);
    const text = this.text(interval);
    return (scope) =>
      withValues(start(scope), end(scope), (x, y) =>
        isValidRange(x, y)
          ? new FeelRange({ value: x, closed: startClosed }, { value: y, closed: endClosed })
          : fail(scope, 'INVALID_TYPE', `Invalid range definition '${text}'`)
      );
  }

  // ConstList: an error item makes the whole list an error.
  private list(node: SyntaxNode): Evaluator {
    const items = this.parts(node).map((n) => this.compile(n));
    return (scope) => {
      const values: Val[] = [];
      for (const item of items) {
        const value = item(scope);
        if (isError(value)) return value;
        values.push(value);
      }
      return values;
    };
  }

  // ConstContext: each entry sees the entries before it. A function entry is added as a
  // function, so it is no entry of the result.
  private context(node: SyntaxNode): Evaluator {
    const entries = node.getChildren('ContextEntry').map((entry) => {
      const key = this.child(entry, 'Key');
      const keyNode = key.firstChild;
      if (!keyNode) throw this.unsupported(key);
      const name =
        keyNode.name === 'StringLiteral'
          ? translateEscapes(this.text(keyNode).slice(1, -1))
          : this.name(keyNode);
      const [, valueNode] = this.parts(entry);
      if (!valueNode) throw this.unsupported(entry, 'a context entry without a value');
      return { name, value: this.compile(valueNode) };
    });
    return (outer) => {
      let scope = outer;
      const values = new Map<string, Val>();
      const functions = new Map<string, FeelFunction[]>();
      for (const { name, value } of entries) {
        const result = value(scope);
        if (isError(result)) return result;
        if (isFunction(result)) {
          functions.set(name, [...(functions.get(name) ?? []), result]);
          scope = scope.withFunction(name, result);
        } else {
          values.set(name, result);
          scope = scope.withVariable(name, result);
        }
      }
      return new FeelContext(values, functions);
    };
  }

  // Ref: a variable that does not exist is null, with a failure.
  private variable(node: SyntaxNode): Evaluator {
    const name = this.name(node);
    return (scope) => {
      const value = scope.variable(name);
      if (value !== undefined) return value;
      scope.state.fail('NO_VARIABLE_FOUND', `No variable found with name '${name}'`);
      return null;
    };
  }

  // PathExpression
  private pathExpression(node: SyntaxNode): Evaluator {
    const [target, key] = this.parts(node) as [SyntaxNode, SyntaxNode];
    const of = this.compile(target);
    const name = this.name(key);
    return (scope) => {
      const value = of(scope);
      return isError(value) ? value : path(scope, value, name);
    };
  }

  // Filter
  private filter(node: SyntaxNode): Evaluator {
    const [listNode, filterNode] = this.parts(node) as [SyntaxNode, SyntaxNode];
    const list = this.compile(listNode);
    const filter = this.compile(filterNode);
    const kind = this.filterKind(filterNode);
    return (scope) => {
      const value = list(scope);
      if (isError(value)) return orNull(value);
      if (!isList(value)) return orNull(expected(scope, 'list', value));
      const perItem = (item: Val) => filter(filterScope(scope, item));
      if (kind.index) return itemAt(value, kind.index);
      if (kind.perItem) return orNull(filterItems(value, perItem));
      const standalone = filter(scope);
      if (isDec(standalone)) return itemAt(value, standalone);
      return orNull(filterItems(value, perItem));
    };
  }

  /**
   * How feel-scala reads a filter from its syntax: a number literal is an index; a comparison
   * or function invocation is tested per item; anything else is evaluated once first, and used as
   * an index when that gives a number. Parentheses do not count: feel-scala's tree has none.
   */
  private filterKind(node: SyntaxNode): { index?: Dec; perItem?: boolean } {
    let inner = node;
    while (inner.name === 'ParenthesizedExpression' && this.parts(inner).length === 1) {
      inner = this.parts(inner)[0] as SyntaxNode;
    }
    if (inner.name === 'NumericLiteral') return { index: new Dec(this.text(inner)) };
    const parts = this.parts(inner);
    if (
      inner.name === 'ArithmeticExpression' &&
      parts.length === 2 &&
      parts[1]?.name === 'NumericLiteral'
    ) {
      return { index: new Dec(this.text(parts[1])).neg() };
    }
    if (inner.name === 'Comparison') {
      // `!=` is `not(=)` in feel-scala's tree, which is no comparison.
      const op = inner.getChild('CompareOp');
      return { perItem: op !== null && this.text(op) !== '!=' };
    }
    if (inner.name === 'FunctionInvocation' || inner.name === 'DateTimeLiteral') {
      return { perItem: true };
    }
    return {};
  }

  // Addition, Subtraction, Multiplication, Division, Exponentiation, ArithmeticNegation
  private arithmetic(node: SyntaxNode): Evaluator {
    // lezer-feel reads `2 * 3 instance of number` as `2 * (3 instance of number)`; feel-scala as
    // `(2 * 3) instance of number`.
    let last = node;
    while (last.name === 'ArithmeticExpression') last = this.parts(last).at(-1) ?? last;
    if (last.name !== 'InstanceOfExpression' || last === node) return this.arithmeticOf(node);
    const [valueNode] = this.parts(last);
    if (!valueNode) throw this.unsupported(last);
    const instead = { node: last, evaluator: this.compile(valueNode) };
    return this.instanceTest(this.arithmeticOf(node, instead), this.typeName(last));
  }

  /** The arithmetic, with `instead.node` (an operand somewhere in it) evaluated by `instead`. */
  private arithmeticOf(
    node: SyntaxNode,
    instead?: { node: SyntaxNode; evaluator: Evaluator }
  ): Evaluator {
    const operand = (n: SyntaxNode): Evaluator => {
      if (instead && n.from === instead.node.from && n.to === instead.node.to) {
        return instead.evaluator;
      }
      return n.name === 'ArithmeticExpression' ? this.arithmeticOf(n, instead) : this.compile(n);
    };
    const parts = this.parts(node);
    if (parts.length === 2 && parts[0]?.name === 'ArithOp' && this.text(parts[0]) === '-') {
      const negated = operand(parts[1] as SyntaxNode);
      return (scope) => orNull(withNumber(scope, negated(scope), (x) => x.neg()));
    }
    if (parts.length !== 3) throw this.unsupported(node);
    const [leftNode, opNode, rightNode] = parts as [SyntaxNode, SyntaxNode, SyntaxNode];
    const left = operand(leftNode);
    const right = operand(rightNode);
    const op = this.text(opNode);
    const apply = ARITHMETIC[op];
    if (!apply) throw this.unsupported(opNode, `the operator ${op}`);
    return (scope) => orNull(withValues(left(scope), right(scope), (x, y) => apply(scope, x, y)));
  }

  // Equal, LessThan, …; `!=` is Not(Equal)
  private comparison(node: SyntaxNode): Evaluator {
    if (node.getChild('in')) return this.inTest(node);
    if (node.getChild('between')) return this.between(node);
    const op = node.getChild('CompareOp');
    const [leftNode, , rightNode] = this.parts(node);
    if (!op || !leftNode || !rightNode) throw this.unsupported(node);
    const left = this.compile(leftNode);
    const right = this.compile(rightNode);
    const operator = this.text(op);
    switch (operator) {
      case '=':
        return (scope) => checkEquality(scope, left(scope), right(scope));
      case '!=':
        return (scope) => {
          const equality = checkEquality(scope, left(scope), right(scope));
          if (isFatal(equality)) return equality;
          const equal = asBoolean(scope, equality);
          return isError(equal) ? null : !equal;
        };
      case '<':
        return (scope) => dualOp(scope, left(scope), right(scope), (o) => o < 0);
      case '<=':
        return (scope) => dualOp(scope, left(scope), right(scope), (o) => o <= 0);
      case '>':
        return (scope) => dualOp(scope, left(scope), right(scope), (o) => o > 0);
      case '>=':
        return (scope) => dualOp(scope, left(scope), right(scope), (o) => o >= 0);
      default:
        throw this.unsupported(op, `the comparison ${operator}`);
    }
  }

  // InstanceOf: compares the type name feel-scala gives the value (getTypeName).
  private instanceOf(node: SyntaxNode): Evaluator {
    const [valueNode] = this.parts(node);
    if (!valueNode) throw this.unsupported(node);
    return this.instanceTest(this.compile(valueNode), this.typeName(node));
  }

  private typeName(node: SyntaxNode): string {
    return this.name(this.child(node, 'Type')).replace(/\s*\.\s*/g, '.');
  }

  private instanceTest(value: Evaluator, type: string): Evaluator {
    return (scope) => {
      const x = value(scope);
      if (isError(x)) return x;
      const actual = typeName(x) === 'date time' ? 'date and time' : typeName(x);
      switch (type) {
        case 'Any':
          return x !== null;
        case 'year-month-duration':
          return actual === 'years and months duration';
        case 'day-time-duration':
          return actual === 'days and time duration';
        default:
          return type === actual;
      }
    };
  }

  // If: a condition that is not a boolean takes the else branch.
  private ifExpression(node: SyntaxNode): Evaluator {
    const [condition, then, otherwise] = this.parts(node).map((n) => this.compile(n)) as [
      Evaluator,
      Evaluator,
      Evaluator,
    ];
    return (scope) => {
      const value = condition(scope);
      if (isFatal(value)) return value;
      return asBoolean(scope, value) === true ? then(scope) : otherwise(scope);
    };
  }

  /** The iterators of `for`, `some` and `every`: each a name and the list it runs over. */
  private iterators(node: SyntaxNode): { name: string; values: Evaluator }[] {
    const inExpressions = this.child(node, 'InExpressions');
    return inExpressions.getChildren('InExpression').map((inExpression) => {
      const [nameNode, contextNode] = this.parts(inExpression) as [SyntaxNode, SyntaxNode];
      if (contextNode?.name !== 'IterationContext') throw this.unsupported(inExpression);
      return { name: this.name(nameNode), values: this.iterationContext(contextNode) };
    });
  }

  // IterationContext: a list, or a range of numbers `a..b`, counting down when b < a.
  private iterationContext(node: SyntaxNode): Evaluator {
    const parts = this.parts(node).map((n) => this.compile(n));
    if (parts.length === 1) return parts[0] as Evaluator;
    const [start, end] = parts as [Evaluator, Evaluator];
    return (scope) =>
      withNumber(scope, start(scope), (x) =>
        withNumber(scope, end(scope), (y) => {
          const step = x.lt(y) ? 1 : -1;
          const values: Dec[] = [];
          for (let v = x; step > 0 ? v.lte(y) : v.gte(y); v = v.plus(step)) values.push(v);
          return values;
        })
      );
  }

  /** withCartesianProduct: every combination of the iterators' values, the first varying slowest. */
  private combinations(
    scope: Scope,
    iterators: { name: string; values: Evaluator }[]
  ): Map<string, Val>[] | FeelError {
    const lists: [string, Val[]][] = [];
    for (const { name, values } of iterators) {
      const list = values(scope);
      if (isError(list)) return list;
      if (!isList(list)) return expected(scope, 'list', list);
      lists.push([name, list]);
    }
    let result: Map<string, Val>[] = [new Map()];
    for (const [name, list] of lists.reverse()) {
      result = list.flatMap((value) => result.map((rest) => new Map([...rest, [name, value]])));
    }
    return lists.length === 0 ? [] : result;
  }

  // For: each iteration sees `partial`, the results so far.
  private forExpression(node: SyntaxNode): Evaluator {
    const iterators = this.iterators(node);
    const [, body] = this.parts(node) as [SyntaxNode, SyntaxNode];
    const ret = this.compile(body);
    // Each iteration sees the results so far as `partial`. Copying them is quadratic, so only
    // a body that can name it gets them: a function defined outside the body cannot see them.
    const seesPartial = this.text(body).includes('partial');
    return (scope) => {
      const combinations = this.combinations(scope, iterators);
      if (isError(combinations)) return orNull(combinations);
      const partial: Val[] = [];
      for (const vars of combinations) {
        const iteration = scope.withVariables(vars);
        const value = ret(
          seesPartial ? iteration.withVariable('partial', [...partial]) : iteration
        );
        // feel-scala keeps a failed iteration's error in the list; it leaves the engine as null.
        if (isFatal(value)) return value;
        partial.push(isError(value) ? null : value);
      }
      return partial;
    };
  }

  // SomeItem, EveryItem
  private quantified(node: SyntaxNode): Evaluator {
    const decisive = node.firstChild?.name === 'some';
    const iterators = this.iterators(node);
    const [, conditionNode] = this.parts(node) as [SyntaxNode, SyntaxNode];
    const condition = this.compile(conditionNode);
    return (scope) => {
      const combinations = this.combinations(scope, iterators);
      if (isError(combinations)) return orNull(combinations);
      return orNull(
        junction(
          scope,
          combinations.map((vars) => () => condition(scope.withVariables(vars))),
          decisive
        )
      );
    };
  }

  private arguments(node: SyntaxNode): Arguments {
    const positional = node.getChild('PositionalParameters');
    if (positional) {
      return { kind: 'positional', values: this.parts(positional).map((n) => this.argument(n)) };
    }
    const named = node.getChild('NamedParameters');
    if (named) {
      const values = new Map<string, Evaluator>();
      for (const parameter of named.getChildren('NamedParameter')) {
        const [nameNode, valueNode] = this.parts(parameter) as [SyntaxNode, SyntaxNode];
        values.set(this.name(nameNode), this.argument(valueNode));
      }
      return { kind: 'named', values };
    }
    return { kind: 'positional', values: [] };
  }

  // FunctionInvocation, QualifiedFunctionInvocation
  private invocation(node: SyntaxNode): Evaluator {
    const callee = node.firstChild;
    if (!callee) throw this.unsupported(node);
    const args = this.arguments(node);
    const shape = argumentShape(args);
    if (callee.name === 'VariableName') {
      const name = this.name(callee);
      return (scope) => {
        const fn =
          findFunction(scope.functionsNamed(name), shape) ??
          findFunction(scope.builtinsNamed(name), shape);
        if (!fn) return noFunction(scope, name, args);
        return invocationResult(scope, name, invokeFunction(scope, fn, args));
      };
    }
    if (callee.name === 'PathExpression') {
      // `a.b(x)`: the function b of the context a, as a context literal defines it. Unlike a
      // plain invocation, feel-scala passes a failure on here instead of making it null.
      const [targetNode, keyNode] = this.parts(callee) as [SyntaxNode, SyntaxNode];
      const target = this.compile(targetNode);
      const name = this.name(keyNode);
      return (scope) => {
        const value = target(scope);
        if (isError(value)) return value;
        if (!isContext(value)) return expected(scope, 'context', value);
        const fn = findFunction(value.functions.get(name) ?? [], shape);
        if (!fn) return fail(scope, 'NO_FUNCTION_FOUND', `No function found with name '${name}'`);
        return invokeFunction(scope, fn, args);
      };
    }
    throw this.unsupported(callee, 'invoking this kind of expression');
  }

  // `@"…"`, and `date("…")`, `time("…")`, `date and time("…")`, `duration("…")` with a string
  // literal: feel-scala's parser reads the value (temporal); text that is no value is null.
  // With any other argument, these are invocations of the built-ins.
  private dateTimeLiteral(node: SyntaxNode): Evaluator {
    const at = node.getChild('AtLiteral');
    if (at) {
      const value =
        parseTemporalLiteral(this.stringLiteral(this.child(at, 'StringLiteral'))) ?? null;
      return () => value;
    }
    const constructor = this.child(node, 'DateTimeConstructor');
    const literal = this.onlyStringArgument(node);
    if (literal !== undefined) {
      const value = TEMPORAL_LITERALS[this.name(constructor)]?.(literal) ?? null;
      return () => value;
    }
    const name = this.name(constructor);
    const args = this.arguments(node);
    const shape = argumentShape(args);
    return (scope) => {
      const fn = findFunction(scope.builtinsNamed(name), shape);
      if (!fn) return noFunction(scope, name, args);
      return invocationResult(scope, name, invokeFunction(scope, fn, args));
    };
  }

  /** The text of a string literal, as feel-scala reads it. */
  private stringLiteral(node: SyntaxNode): string {
    return translateEscapes(this.text(node).slice(1, -1));
  }

  /** The text of the only argument, when it is a positional string literal. */
  private onlyStringArgument(node: SyntaxNode): string | undefined {
    const params = node.getChild('PositionalParameters');
    const args = params ? this.parts(params) : [];
    const [only] = args;
    return args.length === 1 && only?.name === 'StringLiteral'
      ? this.stringLiteral(only)
      : undefined;
  }

  // FunctionDefinition: a closure over the scope it is defined in.
  private functionDefinition(node: SyntaxNode): Evaluator {
    const formal = node.getChild('FormalParameters');
    const params = (formal?.getChildren('FormalParameter') ?? []).map((p) =>
      this.name(this.child(this.child(p, 'ParameterName'), 'Name'))
    );
    const bodyNode = this.child(node, 'FunctionBody');
    if (bodyNode.getChild('external')) throw this.unsupported(bodyNode, 'an external function');
    const body = this.compile(bodyNode);
    return (scope) =>
      new FeelFunction(params, (args) =>
        body(scope.withVariables(new Map(params.map((p, i) => [p, args[i] ?? null]))))
      );
  }
}

/** feel-scala's parsers of temporal literals (FeelParser: parseDate, parseTime, …). */
const TEMPORAL_LITERALS: Record<string, (text: string) => Val | undefined> = {
  date: (text) => FeelDate.parse(text) ?? undefined,
  time: (text) => (isOffsetTime(text) ? parseTime(text) : parseLocalTime(text)),
  'date and time': (text) => {
    const date = FeelDate.parse(text);
    if (date) return new FeelLocalDateTime(date, new FeelLocalTime(0));
    return isOffsetDateTime(text) ? parseDateTimeWithZone(text) : parseLocalDateTime(text);
  },
  duration: (text) => (isYearMonthDuration(text) ? parsePeriod(text) : parseDuration(text)),
};

type Arithmetic = (scope: Scope, x: Val, y: Val) => Result;

const atStartOfDay = (date: FeelDate) => new FeelLocalDateTime(date, new FeelLocalTime(0));

/** Duration.between of two instants or local date-times, in nanoseconds. */
const between = (from: bigint, to: bigint) => new DaysTimeDuration(to - from);

/** x + y, for temporal values (addOp); undefined when the types do not add. */
function addTemporal(x: Val, y: Val): Val | undefined {
  if (isDaysTime(x) && !isDaysTime(y)) return isYearsMonths(y) ? undefined : addTemporal(y, x);
  if (isYearsMonths(x) && !isYearsMonths(y)) return isDaysTime(y) ? undefined : addTemporal(y, x);
  if (isYearsMonths(y)) {
    if (isYearsMonths(x)) return new YearsMonthsDuration(x.totalMonths + y.totalMonths);
    if (isDate(x)) return x.plusMonths(y.totalMonths);
    if (isLocalDateTime(x) || isDateTime(x)) return x.plusMonths(y.totalMonths);
    return undefined;
  }
  if (isDaysTime(y)) {
    if (isDaysTime(x)) return x.plus(y);
    if (isDate(x)) return atStartOfDay(x).plus(y).date;
    if (isLocalTime(x) || isTime(x) || isLocalDateTime(x) || isDateTime(x)) return x.plus(y);
  }
  return undefined;
}

/** x - y, for temporal values (subOp); undefined when the types do not subtract. */
function subtractTemporal(x: Val, y: Val): Val | undefined {
  if (isYearsMonths(y)) {
    const negated = new YearsMonthsDuration(-y.totalMonths);
    return isYearsMonths(x) || isDate(x) || isLocalDateTime(x) || isDateTime(x)
      ? addTemporal(x, negated)
      : undefined;
  }
  if (isDaysTime(y)) {
    const negated = new DaysTimeDuration(-y.nanos);
    return isDaysTime(x) ||
      isDate(x) ||
      isLocalTime(x) ||
      isTime(x) ||
      isLocalDateTime(x) ||
      isDateTime(x)
      ? addTemporal(x, negated)
      : undefined;
  }
  if (isLocalTime(x) && isLocalTime(y)) {
    return between(BigInt(y.nanoOfDay), BigInt(x.nanoOfDay));
  }
  if (isTime(x) && isTime(y)) return x.between(y);
  if (isLocalDateTime(x) && isLocalDateTime(y)) return between(y.epochNanos, x.epochNanos);
  if (isDateTime(x) && isDateTime(y)) return between(y.epochNanos, x.epochNanos);
  if (isDate(x) && isDate(y))
    return between(atStartOfDay(y).epochNanos, atStartOfDay(x).epochNanos);
  return undefined;
}

/** x * y, for a duration and a number: the number's intValue, as feel-scala multiplies. */
function multiplyTemporal(x: Val, y: Val): Val | undefined {
  if (isDec(x) && !isDec(y)) return multiplyTemporal(y, x);
  if (!isDec(y)) return undefined;
  if (isYearsMonths(x)) return new YearsMonthsDuration(x.totalMonths * y.intValue());
  if (isDaysTime(x)) return new DaysTimeDuration(x.nanos * BigInt(y.intValue()));
  return undefined;
}

/** x / y, for durations (divOp): through whole months and milliseconds, as feel-scala divides. */
function divideTemporal(x: Val, y: Val): Val | undefined {
  if (isYearsMonths(x)) {
    if (isDec(y) && !y.isZero()) {
      return new YearsMonthsDuration(new Dec(BigInt(x.totalMonths)).div(y).intValue());
    }
    if (isYearsMonths(y) && y.totalMonths !== 0) {
      return new Dec(BigInt(x.totalMonths) / BigInt(y.totalMonths));
    }
  }
  if (isDaysTime(x)) {
    if (isDec(y) && !y.isZero()) {
      const millis = new Dec(x.millis).div(y).intValue();
      return new DaysTimeDuration(BigInt(millis) * 1_000_000n);
    }
    if (isDaysTime(y) && !y.isZero) {
      // Long division of the milliseconds: under a millisecond, Java divides by zero.
      if (y.millis === 0n) throw new JavaException('/ by zero (ArithmeticException)');
      return new Dec(x.millis / y.millis);
    }
  }
  return undefined;
}

function invalid(scope: Scope, message: string): FeelError {
  return fail(scope, 'INVALID_TYPE', message);
}

const ARITHMETIC: Record<string, Arithmetic> = {
  '+': (scope, x, y) => {
    if (isDec(x) && isDec(y)) return x.plus(y);
    if (typeof x === 'string' && typeof y === 'string') return x + y;
    return addTemporal(x, y) ?? invalid(scope, `Can't add '${show(y)}' to '${show(x)}'`);
  },
  '-': (scope, x, y) => {
    if (isDec(x) && isDec(y)) return x.minus(y);
    return (
      subtractTemporal(x, y) ?? invalid(scope, `Can't subtract '${show(y)}' from '${show(x)}'`)
    );
  },
  '*': (scope, x, y) => {
    if (isDec(x) && isDec(y)) return x.times(y);
    return multiplyTemporal(x, y) ?? invalid(scope, `Can't multiply '${show(x)}' by '${show(y)}'`);
  },
  '/': (scope, x, y) => {
    if (isDec(x) && isDec(y) && !y.isZero()) return x.div(y);
    return divideTemporal(x, y) ?? invalid(scope, `Can't divide '${show(x)}' by '${show(y)}'`);
  },
  '**': (scope, x, y) => {
    if (!isDec(x)) return expected(scope, 'number', x);
    if (!isDec(y)) return expected(scope, 'number', y);
    // A whole exponent in decimals (y.toInt); any other through doubles, as feel-scala's math.pow.
    return y.isInteger()
      ? x.pow(y.intValue())
      : Dec.fromDouble(Math.pow(x.toNumber(), y.toNumber()));
  },
};
