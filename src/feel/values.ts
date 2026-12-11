// FEEL values and the rules feel-scala 1.21.1 applies to them: equality, ordering and which
// values can be compared (impl/interpreter/ValComparator.scala and syntaxtree/Val.scala).
import { compareDates, FeelDate } from './date.ts';
import { type Dec, isDec, JavaException } from './decimal.ts';
import { FeelRange } from './range.ts';
import { scalaMapOrder } from './scala-map.ts';
import {
  DaysTimeDuration,
  FeelDateTime,
  FeelLocalDateTime,
  FeelLocalTime,
  FeelTime,
  type Temporal,
  YearsMonthsDuration,
} from './temporal.ts';

/** A FEEL value. Lists are arrays; a context keeps its entries in order. */
export type Val =
  null | Dec | string | boolean | Temporal | FeelRange | Val[] | FeelContext | FeelFunction;

/**
 * A failed evaluation, feel-scala's `ValError`. Most operations turn it into `null` and record
 * a failure; a few pass it on, so it is a value, not an exception.
 */
export class FeelError {
  readonly message: string;
  constructor(message: string) {
    this.message = message;
  }
}

/**
 * feel-scala's ValFatalError: `?` where no input value is bound. Unlike other errors it is never
 * turned into null: it fails the evaluation, or tells a unary test to bind `?` and try again.
 */
export class FatalError extends FeelError {}

export type Result = Val | FeelError;

/**
 * A FEEL context value: its entries, in order. A function defined in a context literal is no
 * entry: feel-scala keeps it apart, invocable as `context.name(…)` but invisible otherwise.
 */
export class FeelContext {
  readonly entries: ReadonlyMap<string, Val>;
  readonly functions: ReadonlyMap<string, readonly FeelFunction[]>;
  constructor(
    entries: ReadonlyMap<string, Val> = new Map(),
    functions: ReadonlyMap<string, readonly FeelFunction[]> = new Map()
  ) {
    this.entries = entries;
    this.functions = functions;
  }

  get(key: string): Val | undefined {
    return this.entries.get(key);
  }

  /**
   * The entries in the order feel-scala lists them (`get entries`, `string`, `to json`):
   * insertion order up to four entries, the order of a Scala HashMap beyond.
   */
  listed(): [string, Val][] {
    return scalaMapOrder([...this.entries.keys()]).map((key) => [
      key,
      this.entries.get(key) as Val,
    ]);
  }

  /**
   * A new context with `key` set: replaced in place when present, appended otherwise. Like
   * feel-scala's `context put`, the result keeps the entries only, not the functions.
   */
  put(key: string, value: Val): FeelContext {
    const entries = new Map(this.listed());
    entries.set(key, value);
    return new FeelContext(entries);
  }
}

/** A FEEL function: a built-in, or one defined in an expression. */
export class FeelFunction {
  readonly params: readonly string[];
  readonly hasVarArgs: boolean;
  readonly invoke: (args: Val[]) => Result;

  constructor(params: readonly string[], invoke: (args: Val[]) => Result, hasVarArgs = false) {
    this.params = params;
    this.invoke = invoke;
    this.hasVarArgs = hasVarArgs;
  }
}

export const isError = (value: unknown): value is FeelError => value instanceof FeelError;
export const isList = (value: unknown): value is Val[] => Array.isArray(value);
export const isContext = (value: unknown): value is FeelContext => value instanceof FeelContext;
export const isFunction = (value: unknown): value is FeelFunction => value instanceof FeelFunction;
export const isDate = (value: unknown): value is FeelDate => value instanceof FeelDate;
export const isRange = (value: unknown): value is FeelRange => value instanceof FeelRange;
export const isLocalTime = (value: unknown): value is FeelLocalTime =>
  value instanceof FeelLocalTime;
export const isTime = (value: unknown): value is FeelTime => value instanceof FeelTime;
export const isLocalDateTime = (value: unknown): value is FeelLocalDateTime =>
  value instanceof FeelLocalDateTime;
export const isDateTime = (value: unknown): value is FeelDateTime => value instanceof FeelDateTime;
export const isYearsMonths = (value: unknown): value is YearsMonthsDuration =>
  value instanceof YearsMonthsDuration;
export const isDaysTime = (value: unknown): value is DaysTimeDuration =>
  value instanceof DaysTimeDuration;

const TEMPORAL_CLASSES = [
  FeelDate,
  FeelLocalTime,
  FeelTime,
  FeelLocalDateTime,
  FeelDateTime,
  YearsMonthsDuration,
  DaysTimeDuration,
];

export const isTemporal = (value: unknown): value is Temporal =>
  TEMPORAL_CLASSES.some((type) => value instanceof type);

/** The type name feel-scala uses in messages and `instance of`. */
export function typeName(value: Result): string {
  if (value === null) return 'null';
  if (isDec(value)) return 'number';
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'string') return 'string';
  if (isDate(value)) return 'date';
  if (isLocalTime(value) || isTime(value)) return 'time';
  if (isLocalDateTime(value) || isDateTime(value)) return 'date time';
  if (isYearsMonths(value)) return 'years and months duration';
  if (isDaysTime(value)) return 'days and time duration';
  if (isRange(value)) return 'range';
  if (isList(value)) return 'list';
  if (isContext(value)) return 'context';
  if (isFunction(value)) return 'function';
  return 'error';
}

/** Values print as feel-scala prints them in failure messages. */
export function show(value: Result | undefined): string {
  if (value === undefined) return 'null';
  if (value === null) return 'null';
  if (isDec(value)) return value.toString();
  if (typeof value === 'string') return `"${value}"`;
  if (typeof value === 'boolean') return String(value);
  if (isTemporal(value)) return value.toString();
  if (isRange(value)) return value.toString(show);
  if (isList(value)) return `[${value.map(show).join(', ')}]`;
  if (isContext(value)) {
    return `{${[...value.entries].map(([k, v]) => `${k}:${show(v)}`).join(', ')}}`;
  }
  if (isFunction(value)) return `function(${value.params.join(', ')})`;
  return `ValError(${value.message})`;
}

/** Same kind of value, as feel-scala's `hasSameType` compares classes. */
export function sameType(x: Val, y: Val): boolean {
  if (isTemporal(x) || isTemporal(y))
    return x !== null && y !== null && x.constructor === y.constructor;
  return typeName(x) === typeName(y);
}

/** feel-scala's `isComparable`: what `<`, `>`, `min` and `max` accept. */
export function isComparable(value: Val): boolean {
  if (isDec(value) || typeof value === 'string' || isTemporal(value)) return true;
  if (isList(value)) {
    const [head] = value;
    return head !== undefined && isComparable(head) && value.every((v) => sameType(v, head));
  }
  return false;
}

/** The order of two comparable values of the same type (Val.compare). */
export function compareValues(x: Val, y: Val): number {
  if (isDec(x) && isDec(y)) return x.comparedTo(y);
  if (typeof x === 'string' && typeof y === 'string') return x < y ? -1 : x > y ? 1 : 0;
  if (isDate(x) && isDate(y)) return compareDates(x, y);
  if (isTemporal(x) && isTemporal(y) && sameType(x, y)) {
    return (x as { compareTo(other: Temporal): number }).compareTo(y);
  }
  // Lists are comparable, but Val.compare has no case for them: an IllegalArgumentException.
  throw new JavaException(`${show(x)} can not be compared to ${show(y)}`);
}

/**
 * FEEL equality (ValComparator.compare): `true` or `false`, or an error for values of different
 * types. `null` equals only `null`, and is unequal to anything else, never an error.
 */
export function feelEquals(x: Val, y: Val): boolean | FeelError {
  if (x === null || y === null) return x === y;
  if (isDec(x) && isDec(y)) return x.eq(y);
  if (typeof x === 'boolean' && typeof y === 'boolean') return x === y;
  if (typeof x === 'string' && typeof y === 'string') return x === y;
  if (isTemporal(x) && isTemporal(y) && sameType(x, y)) {
    return (x as { equals(other: Temporal): boolean }).equals(y);
  }
  if (isList(x) && isList(y)) {
    return x.length === y.length && x.every((item, i) => feelEquals(item, y[i] as Val) === true);
  }
  if (isContext(x) && isContext(y)) {
    const keys = [...x.entries.keys()];
    return (
      keys.length === y.entries.size &&
      keys.every((k) => y.entries.has(k) && feelEquals(x.get(k) as Val, y.get(k) as Val) === true)
    );
  }
  return new FeelError(`Can't compare '${show(x)}' with '${show(y)}'`);
}

/**
 * Structural equality, as Scala compares case classes: what `list contains` and `distinct
 * values` use. Unlike `feelEquals` it never fails: values of different types are unequal.
 */
export function sameValue(x: Val, y: Val): boolean {
  if (isFunction(x) || isFunction(y)) return x === y;
  if (isRange(x) || isRange(y)) {
    return (
      isRange(x) &&
      isRange(y) &&
      x.start.closed === y.start.closed &&
      x.end.closed === y.end.closed &&
      sameValue(x.start.value, y.start.value) &&
      sameValue(x.end.value, y.end.value)
    );
  }
  return feelEquals(x, y) === true;
}

/**
 * A value as feel-scala's `string` built-in writes it: Java's toString of numbers and dates, a
 * string quoted inside a list or context, a context as `{key:value, …}` in its listed order.
 */
export function toFeelString(value: Val): string {
  if (value === null) return 'null';
  if (typeof value === 'string') return `"${value}"`;
  if (isList(value)) return `[${value.map(toFeelString).join(', ')}]`;
  if (isContext(value)) {
    return `{${value
      .listed()
      .map(([key, v]) => `${key}:${toFeelString(v)}`)
      .join(', ')}}`;
  }
  if (isFunction(value)) return `function(${value.params.join(', ')})`;
  if (isRange(value)) return value.toString(show);
  return String(value);
}
