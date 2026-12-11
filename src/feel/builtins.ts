// Built-in functions, each as feel-scala 1.21.1 defines it (impl/builtin/*.scala). A built-in
// whose arguments do not fit answers "Illegal arguments", which the invocation turns into null.
// Where feel-scala lets a Java exception escape (modulo by zero, a substring out of range), the
// built-in throws a JavaException, which fails the whole evaluation, as in Operaton.
//
// Invoking one of feel-scala's built-ins that is not implemented here is an error of this engine,
// never a silent null: Operaton answers null only for a name it does not know at all.
import { FeelDate } from './date.ts';
import type { FeelRange } from './range.ts';
import {
  DaysTimeDuration,
  FeelDateTime,
  FeelLocalDateTime,
  FeelLocalTime,
  FeelTime,
  parseDateTime,
  parseFeelDuration,
  parseTime,
  YearsMonthsDuration,
} from './temporal.ts';
import { parseZone, systemZone } from './zones.ts';
import {
  ArithmeticError,
  Dec,
  isDec,
  JavaException,
  ROUNDING_MODES,
  type RoundingMode,
} from './decimal.ts';
import { compileJavaRegex, InvalidPatternError, javaReplace, javaSplit } from './java-regex.ts';
import { toJson, fromJson } from './json.ts';
import {
  compareValues,
  FeelContext,
  FeelError,
  feelEquals,
  FeelFunction,
  isComparable,
  isContext,
  isDate,
  isDateTime,
  isDaysTime,
  isYearsMonths,
  isLocalDateTime,
  isLocalTime,
  isTime,
  isFunction,
  isList,
  isRange,
  isTemporal,
  type Result,
  sameType,
  sameValue,
  show,
  toFeelString,
  type Val,
} from './values.ts';

/** Every built-in function name of feel-scala 1.21.1. */
export const FEEL_SCALA_BUILTINS: ReadonlySet<string> = new Set([
  'abs',
  'after',
  'all',
  'and',
  'any',
  'append',
  'assert',
  'before',
  'ceiling',
  'coincides',
  'concatenate',
  'contains',
  'context',
  'context merge',
  'context put',
  'count',
  'date',
  'date and time',
  'day of week',
  'day of year',
  'decimal',
  'distinct values',
  'duplicate values',
  'duration',
  'during',
  'ends with',
  'even',
  'exp',
  'extract',
  'finished by',
  'finishes',
  'flatten',
  'floor',
  'from json',
  'get entries',
  'get or else',
  'get value',
  'includes',
  'index of',
  'insert before',
  'is blank',
  'is defined',
  'is empty',
  'last day of month',
  'list contains',
  'log',
  'lower case',
  'matches',
  'max',
  'mean',
  'median',
  'meets',
  'met by',
  'min',
  'mode',
  'modulo',
  'month of year',
  'not',
  'now',
  'number',
  'odd',
  'or',
  'overlaps after',
  'overlaps before',
  'overlaps',
  'partition',
  'product',
  'put all',
  'put',
  'random number',
  'remove',
  'replace',
  'reverse',
  'round down',
  'round half down',
  'round half up',
  'round up',
  'sort',
  'split',
  'sqrt',
  'started by',
  'starts with',
  'starts',
  'stddev',
  'string join',
  'string length',
  'string',
  'sublist',
  'substring after',
  'substring before',
  'substring',
  'sum',
  'time',
  'to base64',
  'to json',
  'today',
  'trim',
  'union',
  'upper case',
  'uuid',
  'week of year',
  'years and months duration',
]);

/** Thrown when an expression invokes a feel-scala built-in this engine does not have yet. */
export class NotImplementedError extends Error {
  override readonly name = 'NotImplementedError';
}

type Invoke = (args: Val[]) => Result | undefined;

/**
 * A built-in: `invoke` returns `undefined` when its arguments do not fit, which becomes
 * feel-scala's "Illegal arguments" error.
 */
function builtin(params: string[], invoke: Invoke, hasVarArgs = false): FeelFunction {
  return new FeelFunction(
    params,
    (args) => {
      const result = invoke(args);
      // Only `undefined` means the arguments did not fit: `null` is a result of its own.
      return result !== undefined
        ? result
        : new FeelError(`Illegal arguments: ${args.map((a) => `'${show(a)}'`).join(', ')}`);
    },
    hasVarArgs
  );
}

const num = (n: number) => new Dec(n);
const isString = (value: Val | undefined): value is string => typeof value === 'string';

// numbers

function listOfNumbers(list: Val[]): Dec[] | FeelError {
  const bad = list.find((item) => !isDec(item));
  return bad === undefined
    ? (list as Dec[])
    : new FeelError(`expected number but found '${show(bad)}'`);
}

/** A built-in on a list of numbers (or numbers as arguments); an empty list gives `empty`. */
function numbersFunction(f: (numbers: Dec[]) => Val, empty: Val = null): FeelFunction {
  return builtin(
    ['list'],
    ([list]) => {
      if (!isList(list)) return undefined;
      if (list.length === 0) return empty;
      const numbers = listOfNumbers(list);
      return numbers instanceof FeelError ? numbers : f(numbers);
    },
    true
  );
}

const sumOf = (numbers: Dec[]) => numbers.reduce((total, n) => total.plus(n), new Dec(0));
const sortedNumbers = (numbers: Dec[]) => [...numbers].sort((a, b) => a.comparedTo(b));

function extreme(pick: (order: number) => boolean) {
  return builtin(
    ['list'],
    ([list]) => {
      if (!isList(list)) return undefined;
      if (list.length === 0) return null;
      if (!isComparable(list)) return new FeelError(`${show(list)} is not comparable`);
      return list.reduce((best, item) => (pick(compareValues(item, best)) ? item : best));
    },
    true
  );
}

/** setScale(scale.intValue, mode); an ArithmeticException becomes an error. */
function round(n: Dec, scale: Dec, mode: RoundingMode): Val | FeelError {
  try {
    return n.setScale(scale.intValue(), mode);
  } catch (error) {
    if (!(error instanceof ArithmeticError)) throw error;
    return new FeelError(`Failed to apply rounding mode '${mode}': ${error.message}`);
  }
}

function rounding(mode: RoundingMode, params = ['n', 'scale']) {
  return builtin(params, ([n, scale]) =>
    isDec(n) && isDec(scale) ? round(n, scale, mode) : undefined
  );
}

function roundingToWhole(mode: RoundingMode) {
  return builtin(['n'], ([n]) => (isDec(n) ? round(n, new Dec(0), mode) : undefined));
}

/** A function of a double, as Math.* computes it in Java; its result enters FEEL as a double. */
function viaDouble(f: (d: number) => number) {
  return builtin(['number'], ([n]) => (isDec(n) ? Dec.fromDouble(f(n.toNumber())) : undefined));
}

// lists

/** The comparator of Scala's `sortWith(lt)`: Ordering.fromLessThan. */
function sortWith(list: Val[], precedes: FeelFunction): Result {
  const lt = (x: Val, y: Val): boolean => {
    const result = precedes.invoke([x, y]);
    if (typeof result !== 'boolean') {
      throw new FeelError(`expected boolean but found '${show(result)}'`);
    }
    return result;
  };
  try {
    // Array.prototype.sort is stable, as Scala's sortWith is.
    return [...list].sort((x, y) => (lt(x, y) ? -1 : lt(y, x) ? 1 : 0));
  } catch (error) {
    // feel-scala catches any Throwable here.
    if (error instanceof FeelError || error instanceof JavaException) {
      return new FeelError(`fail to sort list by given precedes function: ${error.message}`);
    }
    throw error;
  }
}

function flatten(list: Val[]): Val[] {
  return list.flatMap((item) => (isList(item) ? flatten(item) : [item]));
}

/** ValComparator.equals: compare, and anything but true is false. */
const equalValues = (x: Val, y: Val) => feelEquals(x, y) === true;

/** Distinct by value, keeping the first of equal values (a LinkedHashSet of ValKeys). */
function distinct(list: Val[]): Val[] {
  const kept: Val[] = [];
  for (const item of list) if (!kept.some((k) => equalValues(k, item))) kept.push(item);
  return kept;
}

/** A list index from 1, or from the end when negative; Scala's `slice` takes it from here. */
const listIndex = (length: number, index: number) => (index > 0 ? index - 1 : length + index);

/** Scala's slice: lenient about bounds. */
function slice(list: Val[], from: number, until: number): Val[] {
  const start = Math.max(0, from);
  return until <= start ? [] : list.slice(start, until);
}

/** Boolean folds of `all` and `any`. */
function all(items: Val[]): Val {
  let acc: Val = true;
  for (const item of items) {
    if (acc === false) return false;
    if (acc === true && typeof item === 'boolean') acc = item;
    else if (acc === null && item === false) acc = false;
    else acc = null;
  }
  return acc;
}

function any(items: Val[]): Val {
  let acc: Val = false;
  for (const item of items) {
    if (acc === true) return true;
    if (acc === false && typeof item === 'boolean') acc = item;
    else if (acc === null && item === true) acc = true;
    else acc = null;
  }
  return acc;
}

function joinStrings(list: Val[], delimiter = '', prefix = '', suffix = ''): Val | FeelError {
  if (!list.every((item) => item === null || isString(item))) {
    return new FeelError(`expected a list of strings but found '${show(list)}'`);
  }
  return prefix + list.filter(isString).join(delimiter) + suffix;
}

// strings

/** java.lang.String.substring, which throws StringIndexOutOfBoundsException. */
function javaSubstring(text: string, begin: number, end = text.length): string {
  if (begin < 0 || end > text.length || begin > end) {
    throw new JavaException(
      `begin ${begin}, end ${end}, length ${text.length} (StringIndexOutOfBoundsException)`
    );
  }
  return text.substring(begin, end);
}

const stringIndex = (text: string, index: number) => (index > 0 ? index - 1 : text.length + index);

/** Java's String.trim: every character up to U+0020. */
function javaTrim(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && text.charCodeAt(start) <= 0x20) start++;
  while (end > start && text.charCodeAt(end - 1) <= 0x20) end--;
  return text.slice(start, end);
}

/** Java's String.isBlank: only characters that Character.isWhitespace accepts. */
const JAVA_WHITESPACE = new Set([
  0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x1c, 0x1d, 0x1e, 0x1f, 0x20, 0x1680, 0x2000, 0x2001, 0x2002,
  0x2003, 0x2004, 0x2005, 0x2006, 0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x205f, 0x3000,
]);
const isJavaBlank = (text: string) =>
  [...text].every((char) => JAVA_WHITESPACE.has(char.codePointAt(0) as number));

function withPattern<T>(pattern: string, flags: string, f: (regex: RegExp) => T): T | FeelError {
  try {
    return f(compileJavaRegex(pattern, flags));
  } catch (error) {
    if (error instanceof InvalidPatternError) return new FeelError(`Invalid pattern '${pattern}'`);
    throw error;
  }
}

function replace(input: string, pattern: string, replacement: string, flags = ''): Result {
  return withPattern(pattern, flags, (regex) => {
    try {
      return javaReplace(input, regex, replacement);
    } catch (error) {
      // An illegal group reference: feel-scala's Try turns it into the same error.
      if (error instanceof InvalidPatternError)
        return new FeelError(`Invalid pattern '${pattern}'`);
      throw error;
    }
  });
}

/** A version 7 UUID, as the generator of `uuid()` (timeBasedEpochRandomGenerator) makes it. */
function uuid7(): string {
  const bytes = new Uint8Array(16);
  const crypto = (globalThis as { crypto?: { getRandomValues(array: Uint8Array): Uint8Array } })
    .crypto;
  if (crypto) crypto.getRandomValues(bytes);
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  let time = Date.now();
  for (let i = 5; i >= 0; i--) {
    bytes[i] = time % 256;
    time = Math.floor(time / 256);
  }
  bytes[6] = ((bytes[6] as number) & 0x0f) | 0x70;
  bytes[8] = ((bytes[8] as number) & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function utf8(text: string): number[] {
  const bytes: number[] = [];
  for (const char of text) {
    let code = char.codePointAt(0) as number;
    // A lone surrogate becomes '?', as Java's encoder replaces it.
    if (code >= 0xd800 && code <= 0xdfff) code = 0x3f;
    if (code < 0x80) bytes.push(code);
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 63));
    else if (code < 0x10000) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 63),
        0x80 | ((code >> 6) & 63),
        0x80 | (code & 63)
      );
    }
  }
  return bytes;
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function base64(bytes: number[]): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const [a = 0, b = 0, c = 0] = [bytes[i], bytes[i + 1], bytes[i + 2]];
    const n = (a << 16) | (b << 8) | c;
    out += BASE64[(n >> 18) & 63] ?? '';
    out += BASE64[(n >> 12) & 63] ?? '';
    out += i + 1 < bytes.length ? (BASE64[(n >> 6) & 63] ?? '') : '=';
    out += i + 2 < bytes.length ? (BASE64[n & 63] ?? '') : '=';
  }
  return out;
}

// contexts

const isListOfStrings = (list: Val[]): list is string[] => list.every(isString);

function contextPutPath(context: FeelContext, keys: string[], value: Val): FeelContext {
  const [key, ...rest] = keys as [string, ...string[]];
  if (rest.length === 0) return context.put(key, value);
  const inner = context.get(key);
  return context.put(
    key,
    contextPutPath(isContext(inner) ? inner : new FeelContext(), rest, value)
  );
}

const contextPutWithKeys = builtin(['context', 'keys', 'value'], ([context, keys, value]) => {
  if (!isContext(context) || !isList(keys)) return undefined;
  if (keys.length === 0) return null;
  if (!isListOfStrings(keys)) return undefined;
  return contextPutPath(context, keys, value as Val);
});

const contextPut = builtin(['context', 'key', 'value'], ([context, key, value]) => {
  if (isContext(context) && isString(key)) return context.put(key, value as Val);
  if (isContext(context) && isList(key))
    return contextPutWithKeys.invoke([context, key, value as Val]);
  return undefined;
});

function getValuePath(context: FeelContext, keys: string[]): Val {
  let current: Val = context;
  for (const [i, key] of keys.entries()) {
    if (!isContext(current)) return null;
    const value = current.get(key);
    if (value === undefined) return null;
    if (i === keys.length - 1) return value;
    current = value;
  }
  return null;
}

const getValueByKeys = builtin(['context', 'keys'], ([context, keys]) => {
  if (!isContext(context) || !isList(keys)) return undefined;
  return isListOfStrings(keys) ? getValuePath(context, keys) : null;
});

function getValue(params: string[]) {
  return builtin(params, ([context, key]) => {
    if (isContext(context) && isList(key)) return getValueByKeys.invoke([context, key]);
    if (isContext(context) && isString(key)) return context.get(key) ?? null;
    return undefined;
  });
}

const entriesOf = (context: FeelContext) =>
  context.listed().map(
    ([key, value]) =>
      new FeelContext(
        new Map([
          ['key', key],
          ['value', value],
        ])
      )
  );

/** A context built as Scala's toMap builds a Map: a key given twice keeps its first place. */
function contextOf(entries: [string, Val][]): FeelContext {
  const map = new Map<string, Val>();
  for (const [key, value] of entries) map.set(key, value);
  return new FeelContext(map);
}

// conversions

/** ValNumber(String): Java's BigDecimal(String), or an error. */
function parseNumber(text: string): Val | FeelError {
  return Dec.parse(text) ?? new FeelError(`Can't parse '${text}' as a number`);
}

// temporal values (ConversionBuiltinFunctions and TemporalBuiltinFunctions)

/** The date of a date, local date-time or date-time; undefined for any other value. */
function dateOf(value: Val | undefined): FeelDate | undefined {
  if (isDate(value)) return value;
  if (isLocalDateTime(value)) return value.date;
  if (isDateTime(value)) return value.local.date;
  return undefined;
}

/** ZoneId.of, which throws a DateTimeException that feel-scala does not catch. */
function javaZone(text: string) {
  const zone = parseZone(text);
  if (!zone)
    throw new JavaException(`Invalid ID for region-based ZoneId: ${text} (DateTimeException)`);
  return zone;
}

/** LocalTime.of from FEEL numbers: the second's fraction in nanoseconds. */
function localTimeOf(
  hour: Dec,
  minute: Dec,
  second: Dec,
  withNanos = true
): FeelLocalTime | undefined {
  const nano = withNanos ? second.rem(new Dec(1)).times(new Dec(1_000_000_000)).intValue() : 0;
  return FeelLocalTime.of(hour.intValue(), minute.intValue(), second.intValue(), nano);
}

/** A date-time of a date and a time: zoned if the time is, else local (dateTime2). */
function dateAndTime(date: FeelDate, time: Val): Val | undefined {
  if (isLocalTime(time)) return new FeelLocalDateTime(date, time);
  if (!isTime(time)) return undefined;
  const local = new FeelLocalDateTime(date, time.local);
  return time.zone
    ? FeelDateTime.ofLocal(local, time.zone)
    : new FeelDateTime(local, time.offset, { offset: time.offset });
}

function onDate(f: (date: FeelDate) => Val) {
  return builtin(['date'], ([value]) => {
    const date = dateOf(value);
    return date ? f(date) : undefined;
  });
}

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const TEMPORAL_BUILTINS: [string, FeelFunction[]][] = [
  [
    'date',
    [
      builtin(['from'], ([from]) => {
        if (isString(from)) {
          return FeelDate.parse(from) ?? new FeelError(`Failed to parse date from '${from}'`);
        }
        return dateOf(from);
      }),
      builtin(['year', 'month', 'day'], ([year, month, day]) => {
        if (!isDec(year) || !isDec(month) || !isDec(day)) return undefined;
        return (
          FeelDate.of(year.intValue(), month.intValue(), day.intValue()) ??
          new FeelError(
            `Failed to parse date from: year=${show(year)}, month=${show(month)}, day=${show(day)}`
          )
        );
      }),
    ],
  ],
  [
    'time',
    [
      builtin(['from'], ([from]) => {
        if (isString(from)) {
          return parseTime(from) ?? new FeelError(`Failed to parse time from '${from}'`);
        }
        if (isLocalDateTime(from)) return from.time;
        if (isDateTime(from)) {
          return new FeelTime(from.local.time, from.offset, from.hasZone ? from.zone : null);
        }
        if (isDate(from)) return new FeelTime(new FeelLocalTime(0), 0);
        return undefined;
      }),
      builtin(['hour', 'minute', 'second'], ([hour, minute, second]) => {
        if (!isDec(hour) || !isDec(minute) || !isDec(second)) return undefined;
        return (
          localTimeOf(hour, minute, second) ??
          new FeelError(
            `Failed to parse local-time from: hour=${show(hour)}, minute=${show(minute)}, second=${show(second)}`
          )
        );
      }),
      builtin(['hour', 'minute', 'second', 'offset'], ([hour, minute, second, offset]) => {
        if (!isDec(hour) || !isDec(minute) || !isDec(second)) return undefined;
        const failed = () =>
          new FeelError(
            `Failed to parse time from: hour=${show(hour)}, minute=${show(minute)}, second=${show(second)}, offset=${show(offset as Val)}`
          );
        if (offset === null) return localTimeOf(hour, minute, second, false) ?? failed();
        if (!isDaysTime(offset)) return undefined;
        const local = localTimeOf(hour, minute, second);
        // ZoneOffset.ofTotalSeconds(getSeconds.toInt): at most 18 hours either way.
        const seconds = Number(BigInt.asIntN(32, offset.seconds));
        if (!local || Math.abs(seconds) > 18 * 3600) return failed();
        return new FeelTime(local, seconds);
      }),
    ],
  ],
  [
    'date and time',
    [
      builtin(['from'], ([from]) =>
        isString(from)
          ? (parseDateTime(from) ?? new FeelError(`Failed to parse date-time from '${from}'`))
          : undefined
      ),
      builtin(['date', 'time'], ([date, time]) => {
        if (isString(time) && isLocalDateTime(date))
          return FeelDateTime.ofLocal(date, javaZone(time));
        if (isString(time) && isDateTime(date)) return date.withZoneSameInstant(javaZone(time));
        const day = dateOf(date);
        return day ? dateAndTime(day, time as Val) : undefined;
      }),
    ],
  ],
  [
    'duration',
    [
      builtin(['from'], ([from]) =>
        isString(from)
          ? (parseFeelDuration(from) ?? new FeelError(`Failed to parse duration from '${from}'`))
          : undefined
      ),
    ],
  ],
  [
    'years and months duration',
    [
      builtin(['from', 'to'], ([from, to]) => {
        const [start, end] = [dateOf(from), dateOf(to)];
        return start && end ? new YearsMonthsDuration(start.monthsUntil(end)) : undefined;
      }),
    ],
  ],
  ['now', [builtin([], () => FeelDateTime.now(systemZone()))]],
  ['today', [builtin([], () => FeelDateTime.now(systemZone()).local.date)]],
  ['day of year', [onDate((date) => num(date.dayOfYear))]],
  ['day of week', [onDate((date) => DAYS[date.weekday - 1] as string)]],
  ['month of year', [onDate((date) => MONTHS[date.month - 1] as string)]],
  ['week of year', [onDate((date) => num(date.weekOfYear))]],
  ['last day of month', [onDate((date) => date.withLastDayOfMonth())]],
];

const GROUPING = [' ', ',', '.'];
const DECIMAL = [',', '.'];

// ranges (RangeBuiltinFunction)

type RangeArgs = [Val, Val];
type RangeInvoke = (x: Val, y: Val) => Result | undefined;

const isPointValue = (value: Val): boolean => isDec(value) || isTemporal(value);

/** RangeBuiltinFunction.isComparable: points of one type, or ranges of points of that type. */
function rangeComparable(x: Val, y: Val): boolean {
  if (isRange(x)) return rangeComparable(isRange(y) ? y.start.value : y, x.start.value);
  if (isRange(y)) return rangeComparable(x, y.start.value);
  return isPointValue(x) && isPointValue(y) && sameType(x, y);
}

const lt = (x: Val, y: Val) => compareValues(x, y) < 0;
const gt = (x: Val, y: Val) => compareValues(x, y) > 0;
const eq = (x: Val, y: Val) => sameValue(x, y);

function rangeBuiltin(params: [string, string], invoke: RangeInvoke): FeelFunction {
  return builtin(params, (args) => {
    const [x, y] = args as RangeArgs;
    if (!rangeComparable(x, y)) return undefined;
    const result = invoke(x, y);
    // The arguments passed the check but fit none of the function's cases: Scala's MatchError.
    if (result === undefined) throw new JavaException(`scala.MatchError: (${show(x)},${show(y)})`);
    return result;
  });
}

/** One function per parameter pair; each answers only for its own shape of arguments. */
function rangeFunctions(
  shapes: [string, string][],
  invoke: (x: Val, y: Val) => boolean | undefined
): FeelFunction[] {
  return shapes.map((params) => rangeBuiltin(params, invoke));
}

const POINT_POINT: [string, string] = ['point1', 'point2'];
const POINT_RANGE: [string, string] = ['point', 'range'];
const RANGE_POINT: [string, string] = ['range', 'point'];
const RANGE_RANGE: [string, string] = ['range1', 'range2'];

const RANGE_BUILTINS: [string, FeelFunction[]][] = [
  [
    'before',
    rangeFunctions([POINT_POINT, POINT_RANGE, RANGE_POINT, RANGE_RANGE], (x, y) => {
      if (isRange(x) && isRange(y)) {
        const [end1, start2] = [x.end, y.start];
        return (
          lt(end1.value, start2.value) ||
          ((!end1.closed || !start2.closed) && eq(end1.value, start2.value))
        );
      }
      if (isRange(y)) return lt(x, y.start.value) || (eq(x, y.start.value) && !y.start.closed);
      if (isRange(x)) return lt(x.end.value, y) || (eq(x.end.value, y) && !x.end.closed);
      return lt(x, y);
    }),
  ],
  [
    'after',
    rangeFunctions([POINT_POINT, POINT_RANGE, RANGE_POINT, RANGE_RANGE], (x, y) => {
      if (isRange(x) && isRange(y)) {
        const [start1, end2] = [x.start, y.end];
        return (
          gt(start1.value, end2.value) ||
          ((!start1.closed || !end2.closed) && eq(start1.value, end2.value))
        );
      }
      if (isRange(y)) return gt(x, y.end.value) || (eq(x, y.end.value) && !y.end.closed);
      if (isRange(x)) return gt(x.start.value, y) || (eq(x.start.value, y) && !x.start.closed);
      return gt(x, y);
    }),
  ],
  [
    'meets',
    rangeFunctions([RANGE_RANGE], (x, y) => {
      if (!isRange(x) || !isRange(y)) return undefined;
      return x.end.closed && y.start.closed && eq(x.end.value, y.start.value);
    }),
  ],
  [
    'met by',
    rangeFunctions([RANGE_RANGE], (x, y) => {
      if (!isRange(x) || !isRange(y)) return undefined;
      return x.start.closed && y.end.closed && eq(x.start.value, y.end.value);
    }),
  ],
  [
    'overlaps',
    rangeFunctions([RANGE_RANGE], (x, y) => {
      if (!isRange(x) || !isRange(y)) return undefined;
      const [s1, e1, s2, e2] = [x.start, x.end, y.start, y.end];
      return (
        (gt(e1.value, s2.value) || (eq(e1.value, s2.value) && e1.closed && s2.closed)) &&
        (lt(s1.value, e2.value) || (eq(s1.value, e2.value) && s1.closed && e2.closed))
      );
    }),
  ],
  [
    'overlaps before',
    rangeFunctions([RANGE_RANGE], (x, y) => {
      if (!isRange(x) || !isRange(y)) return undefined;
      return overlapsBefore(x, y);
    }),
  ],
  [
    'overlaps after',
    rangeFunctions([RANGE_RANGE], (x, y) => {
      if (!isRange(x) || !isRange(y)) return undefined;
      return overlapsBefore(y, x);
    }),
  ],
  [
    'finishes',
    rangeFunctions([POINT_RANGE, RANGE_RANGE], (x, y) => {
      if (!isRange(y)) return undefined;
      if (!isRange(x)) return y.end.closed && eq(y.end.value, x);
      const [s1, e1, s2, e2] = [x.start, x.end, y.start, y.end];
      return (
        e1.closed === e2.closed &&
        eq(e1.value, e2.value) &&
        (gt(s1.value, s2.value) || (eq(s1.value, s2.value) && (!s1.closed || s2.closed)))
      );
    }),
  ],
  [
    'finished by',
    rangeFunctions([RANGE_POINT, RANGE_RANGE], (x, y) => {
      if (!isRange(x)) return undefined;
      if (!isRange(y)) return x.end.closed && eq(x.end.value, y);
      const [s1, e1, s2, e2] = [x.start, x.end, y.start, y.end];
      return (
        e1.closed === e2.closed &&
        eq(e1.value, e2.value) &&
        (lt(s1.value, s2.value) || (eq(s1.value, s2.value) && (s1.closed || !s2.closed)))
      );
    }),
  ],
  [
    'includes',
    rangeFunctions([RANGE_POINT, RANGE_RANGE], (x, y) => {
      if (!isRange(x)) return undefined;
      return isRange(y) ? includesRange(x, y) : includesPoint(x, y);
    }),
  ],
  [
    'during',
    rangeFunctions([POINT_RANGE, RANGE_RANGE], (x, y) => {
      if (!isRange(y)) return undefined;
      return isRange(x) ? includesRange(y, x) : includesPoint(y, x);
    }),
  ],
  [
    'starts',
    rangeFunctions([POINT_RANGE, RANGE_RANGE], (x, y) => {
      if (!isRange(y)) return undefined;
      if (!isRange(x)) return eq(y.start.value, x) && y.start.closed;
      return startsWith(x, y);
    }),
  ],
  [
    'started by',
    rangeFunctions([RANGE_POINT, RANGE_RANGE], (x, y) => {
      if (!isRange(x)) return undefined;
      if (!isRange(y)) return eq(x.start.value, y) && x.start.closed;
      return startsWith(y, x);
    }),
  ],
  [
    'coincides',
    rangeFunctions([POINT_POINT, RANGE_RANGE], (x, y) => {
      if (isRange(x) && isRange(y)) {
        return (
          eq(x.start.value, y.start.value) &&
          x.start.closed === y.start.closed &&
          eq(x.end.value, y.end.value) &&
          x.end.closed === y.end.closed
        );
      }
      // A point and a range are no case of their own: they are unequal points.
      return eq(x, y);
    }),
  ],
];

function overlapsBefore(x: FeelRange, y: FeelRange): boolean {
  const [s1, e1, s2, e2] = [x.start, x.end, y.start, y.end];
  return (
    (lt(s1.value, s2.value) || (eq(s1.value, s2.value) && s1.closed && !s2.closed)) &&
    (gt(e1.value, s2.value) || (eq(e1.value, s2.value) && e1.closed && s2.closed)) &&
    (lt(e1.value, e2.value) || (eq(e1.value, e2.value) && (!e1.closed || e2.closed)))
  );
}

/** includes(range1, range2), and during(range2, range1). */
function includesRange(outer: FeelRange, inner: FeelRange): boolean {
  const [s1, e1, s2, e2] = [outer.start, outer.end, inner.start, inner.end];
  return (
    (lt(s1.value, s2.value) || (eq(s1.value, s2.value) && (s1.closed || !s2.closed))) &&
    (gt(e1.value, e2.value) || (eq(e1.value, e2.value) && (e1.closed || !e2.closed)))
  );
}

function includesPoint(range: FeelRange, point: Val): boolean {
  const { start, end } = range;
  return (
    (lt(start.value, point) && gt(end.value, point)) ||
    (eq(start.value, point) && start.closed) ||
    (eq(end.value, point) && end.closed)
  );
}

/** starts(range1, range2), and started by(range2, range1). */
function startsWith(x: FeelRange, y: FeelRange): boolean {
  const [s1, e1, s2, e2] = [x.start, x.end, y.start, y.end];
  return (
    eq(s1.value, s2.value) &&
    s1.closed === s2.closed &&
    (lt(e1.value, e2.value) || (eq(e1.value, e2.value) && (!e1.closed || e2.closed)))
  );
}

const BUILTINS: ReadonlyMap<string, readonly FeelFunction[]> = new Map<string, FeelFunction[]>([
  // BooleanBuiltinFunctions
  ['not', [builtin(['negand'], ([b]) => (typeof b === 'boolean' ? !b : null))]],
  ['is defined', [builtin(['value'], ([value]) => value !== null)]],
  [
    'get or else',
    [builtin(['value', 'default'], ([value, fallback]) => (value === null ? fallback : value))],
  ],
  [
    'assert',
    [
      builtin(['value', 'condition'], ([value, condition]) =>
        condition === true ? value : new FeelError('The condition is not fulfilled')
      ),
      builtin(['value', 'condition', 'cause'], ([value, condition, cause]) => {
        if (condition === true) return value;
        return isString(cause) ? new FeelError(cause) : undefined;
      }),
    ],
  ],

  // ListBuiltinFunctions
  [
    'list contains',
    [
      builtin(['list', 'element'], ([list, element]) =>
        isList(list) ? list.some((item) => sameValue(item, element as Val)) : undefined
      ),
    ],
  ],
  ['count', [builtin(['list'], ([list]) => (isList(list) ? num(list.length) : undefined))]],
  ['min', [extreme((order) => order < 0)]],
  ['max', [extreme((order) => order > 0)]],
  ['sum', [numbersFunction(sumOf)]],
  ['product', [numbersFunction((ns) => ns.reduce((total, n) => total.times(n), new Dec(1)))]],
  ['mean', [numbersFunction((ns) => sumOf(ns).div(num(ns.length)))]],
  [
    'median',
    [
      numbersFunction((ns) => {
        const sorted = sortedNumbers(ns);
        const middle = Math.floor(sorted.length / 2);
        if (sorted.length % 2 === 1) return sorted[middle] as Dec;
        return (sorted[middle - 1] as Dec).plus(sorted[middle] as Dec).div(num(2));
      }),
    ],
  ],
  [
    'stddev',
    [
      numbersFunction((ns) => {
        const mean = sumOf(ns).div(num(ns.length));
        const deviation = ns.reduce((d, n) => d.plus(n.minus(mean).pow(2)), new Dec(0));
        // n − 1 = 0 throws ArithmeticException in feel-scala, failing the evaluation.
        return Dec.fromDouble(Math.sqrt(deviation.div(num(ns.length - 1)).toNumber()));
      }),
    ],
  ],
  [
    'mode',
    [
      numbersFunction((ns) => {
        const counts: [Dec, number][] = [];
        for (const n of ns) {
          const seen = counts.find(([m]) => m.eq(n));
          if (seen) seen[1]++;
          else counts.push([n, 1]);
        }
        const most = Math.max(...counts.map(([, c]) => c));
        return sortedNumbers(counts.filter(([, c]) => c === most).map(([n]) => n));
      }, []),
    ],
  ],
  ['and', [builtin(['list'], ([list]) => (isList(list) ? all(list) : undefined), true)]],
  ['all', [builtin(['list'], ([list]) => (isList(list) ? all(list) : undefined), true)]],
  ['or', [builtin(['list'], ([list]) => (isList(list) ? any(list) : undefined), true)]],
  ['any', [builtin(['list'], ([list]) => (isList(list) ? any(list) : undefined), true)]],
  [
    'sublist',
    [
      builtin(['list', 'start'], ([list, start]) => {
        if (!isList(list) || !isDec(start)) return undefined;
        if (start.isZero()) return new FeelError('start position must be a non-zero number');
        return slice(list, listIndex(list.length, start.intValue()), list.length);
      }),
      builtin(['list', 'start', 'length'], ([list, start, length]) => {
        if (!isList(list) || !isDec(start) || !isDec(length)) return undefined;
        if (start.isZero()) return new FeelError('start position must be a non-zero number');
        const from = listIndex(list.length, start.intValue());
        return slice(list, from, from + length.intValue());
      }),
    ],
  ],
  [
    'append',
    [
      builtin(
        ['list', 'items'],
        ([list, items]) => (isList(list) && isList(items) ? [...list, ...items] : undefined),
        true
      ),
    ],
  ],
  [
    'concatenate',
    [
      builtin(
        ['lists'],
        ([lists]) => (isList(lists) ? lists.flatMap((l) => (isList(l) ? l : [l])) : undefined),
        true
      ),
    ],
  ],
  [
    'insert before',
    [
      builtin(['list', 'position', 'newItem'], ([list, position, item]) => {
        if (!isList(list) || !isDec(position)) return undefined;
        if (position.isZero()) return new FeelError('position must be a non-zero number');
        const at = Math.max(0, listIndex(list.length, position.intValue()));
        return [...list.slice(0, at), item as Val, ...list.slice(at)];
      }),
    ],
  ],
  [
    'remove',
    [
      builtin(['list', 'position'], ([list, position]) => {
        if (!isList(list) || !isDec(position)) return undefined;
        if (position.isZero()) return new FeelError('position must be a non-zero number');
        const at = listIndex(list.length, position.intValue());
        const after = listIndex(list.length, position.intValue() + 1);
        return [...list.slice(0, Math.max(0, at)), ...list.slice(Math.max(0, after))];
      }),
    ],
  ],
  ['reverse', [builtin(['list'], ([list]) => (isList(list) ? [...list].reverse() : undefined))]],
  [
    'index of',
    [
      builtin(['list', 'match'], ([list, match]) =>
        isList(list)
          ? list.flatMap((item, i) => (equalValues(item, match as Val) ? [num(i + 1)] : []))
          : undefined
      ),
    ],
  ],
  [
    'union',
    [
      builtin(
        ['lists'],
        ([lists]) =>
          isList(lists) ? distinct(lists.flatMap((l) => (isList(l) ? l : [l]))) : undefined,
        true
      ),
    ],
  ],
  ['distinct values', [builtin(['list'], ([list]) => (isList(list) ? distinct(list) : undefined))]],
  [
    'duplicate values',
    [
      builtin(['list'], ([list]) =>
        isList(list)
          ? distinct(list).filter((x) => list.filter((y) => equalValues(y, x)).length > 1)
          : undefined
      ),
    ],
  ],
  ['flatten', [builtin(['list'], ([list]) => (isList(list) ? flatten(list) : undefined))]],
  [
    'sort',
    [
      builtin(['list', 'precedes'], ([list, precedes]) => {
        if (!isList(list) || !isFunction(precedes)) return undefined;
        if (precedes.params.length !== 2) {
          return new FeelError(
            `expect boolean function with 2 arguments, but found '${precedes.params.length}'`
          );
        }
        return sortWith(list, precedes);
      }),
    ],
  ],
  [
    'string join',
    [
      builtin(['list'], ([list]) => (isList(list) ? joinStrings(list) : undefined)),
      builtin(['list', 'delimiter'], ([list, delimiter]) => {
        if (!isList(list)) return undefined;
        if (isString(delimiter)) return joinStrings(list, delimiter);
        return delimiter === null ? joinStrings(list) : undefined;
      }),
      builtin(['list', 'delimiter', 'prefix', 'suffix'], ([list, delimiter, prefix, suffix]) => {
        if (!isList(list)) return undefined;
        if (isString(prefix) && isString(suffix)) {
          if (isString(delimiter)) return joinStrings(list, delimiter, prefix, suffix);
          if (delimiter === null) return joinStrings(list, '', prefix, suffix);
        }
        if (prefix === null && suffix === null) {
          if (isString(delimiter)) return joinStrings(list, delimiter);
          if (delimiter === null) return joinStrings(list);
        }
        return undefined;
      }),
    ],
  ],
  ['is empty', [builtin(['list'], ([list]) => (isList(list) ? list.length === 0 : undefined))]],
  [
    'partition',
    [
      builtin(['list', 'size'], ([list, size]) => {
        if (!isList(list) || !isDec(size)) return undefined;
        const n = size.intValue();
        if (n <= 0)
          return new FeelError(`'size' should be greater than zero but was '${show(size)}'`);
        const parts: Val[] = [];
        for (let i = 0; i < list.length; i += n) parts.push(list.slice(i, i + n));
        return parts;
      }),
    ],
  ],

  // NumericBuiltinFunctions
  [
    'decimal',
    [
      builtin(['n', 'scale'], ([n, scale]) =>
        isDec(n) && isDec(scale) ? round(n, scale, 'HALF_EVEN') : undefined
      ),
      builtin(['n', 'scale', 'mode'], ([n, scale, mode]) => {
        if (!isDec(n) || !isDec(scale) || !isString(mode)) return undefined;
        const roundingMode = mode.toUpperCase() as RoundingMode;
        if (ROUNDING_MODES.includes(roundingMode)) return round(n, scale, roundingMode);
        return new FeelError(
          `Illegal argument '${mode}' for rounding mode. Must be one of: ${ROUNDING_MODES.join(', ')}`
        );
      }),
    ],
  ],
  ['floor', [roundingToWhole('FLOOR'), rounding('FLOOR', ['n', 'scala'])]],
  ['ceiling', [roundingToWhole('CEILING'), rounding('CEILING')]],
  [
    'abs',
    ['number', 'n'].map((param) =>
      builtin([param], ([n]) => {
        if (isDec(n)) return n.abs();
        if (isYearsMonths(n)) return new YearsMonthsDuration(Math.abs(n.totalMonths));
        if (isDaysTime(n)) return new DaysTimeDuration(n.nanos < 0n ? -n.nanos : n.nanos);
        return undefined;
      })
    ),
  ],
  [
    'modulo',
    [
      builtin(['dividend', 'divisor'], ([dividend, divisor]) => {
        if (!isDec(dividend) || !isDec(divisor)) return undefined;
        return dividend.rem(divisor).plus(divisor).rem(divisor);
      }),
    ],
  ],
  [
    'sqrt',
    [
      builtin(['number'], ([n]) => {
        if (!isDec(n)) return undefined;
        return n.isNegative() ? null : Dec.fromDouble(Math.sqrt(n.toNumber()));
      }),
    ],
  ],
  ['log', [viaDouble(Math.log)]],
  ['exp', [viaDouble(Math.exp)]],
  ['odd', [builtin(['number'], ([n]) => (isDec(n) ? n.abs().rem(num(2)).eq(1) : undefined))]],
  ['even', [builtin(['number'], ([n]) => (isDec(n) ? n.rem(num(2)).eq(0) : undefined))]],
  ['round up', [rounding('UP')]],
  ['round down', [rounding('DOWN')]],
  ['round half up', [rounding('HALF_UP')]],
  ['round half down', [rounding('HALF_DOWN', ['n', 'scala'])]],
  ['random number', [builtin([], () => Dec.fromDouble(Math.random()))]],

  // StringBuiltinFunctions
  [
    'substring',
    [
      builtin(['string', 'start position'], ([text, start]) => {
        if (!isString(text) || !isDec(start)) return undefined;
        return javaSubstring(text, stringIndex(text, start.intValue()));
      }),
      builtin(['string', 'start position', 'length'], ([text, start, length]) => {
        if (!isString(text) || !isDec(start) || !isDec(length)) return undefined;
        const begin = stringIndex(text, start.intValue());
        return javaSubstring(text, begin, Math.min(begin + length.intValue(), text.length));
      }),
    ],
  ],
  [
    'string length',
    [builtin(['string'], ([text]) => (isString(text) ? num(text.length) : undefined))],
  ],
  [
    'upper case',
    [builtin(['string'], ([text]) => (isString(text) ? text.toUpperCase() : undefined))],
  ],
  [
    'lower case',
    [builtin(['string'], ([text]) => (isString(text) ? text.toLowerCase() : undefined))],
  ],
  [
    'substring before',
    [
      builtin(['string', 'match'], ([text, match]) => {
        if (!isString(text) || !isString(match)) return undefined;
        const index = text.indexOf(match);
        return index > 0 ? text.substring(0, index) : '';
      }),
    ],
  ],
  [
    'substring after',
    [
      builtin(['string', 'match'], ([text, match]) => {
        if (!isString(text) || !isString(match)) return undefined;
        const index = text.indexOf(match);
        return index >= 0 ? text.substring(index + match.length) : '';
      }),
    ],
  ],
  [
    'replace',
    [
      builtin(['input', 'pattern', 'replacement'], ([input, pattern, replacement]) =>
        isString(input) && isString(pattern) && isString(replacement)
          ? replace(input, pattern, replacement)
          : undefined
      ),
      builtin(
        ['input', 'pattern', 'replacement', 'flags'],
        ([input, pattern, replacement, flags]) =>
          isString(input) && isString(pattern) && isString(replacement) && isString(flags)
            ? replace(input, pattern, replacement, flags)
            : undefined
      ),
    ],
  ],
  [
    'contains',
    [
      builtin(['string', 'match'], ([text, match]) =>
        isString(text) && isString(match) ? text.includes(match) : undefined
      ),
    ],
  ],
  [
    'starts with',
    [
      builtin(['string', 'match'], ([text, match]) =>
        isString(text) && isString(match) ? text.startsWith(match) : undefined
      ),
    ],
  ],
  [
    'ends with',
    [
      builtin(['string', 'match'], ([text, match]) =>
        isString(text) && isString(match) ? text.endsWith(match) : undefined
      ),
    ],
  ],
  [
    'matches',
    [
      builtin(['input', 'pattern'], ([input, pattern]) =>
        isString(input) && isString(pattern)
          ? withPattern(pattern, '', (regex) => regex.test(input))
          : undefined
      ),
      builtin(['input', 'pattern', 'flags'], ([input, pattern, flags]) =>
        isString(input) && isString(pattern) && isString(flags)
          ? withPattern(pattern, flags, (regex) => regex.test(input))
          : undefined
      ),
    ],
  ],
  [
    'split',
    [
      builtin(['string', 'delimiter'], ([text, delimiter]) => {
        if (!isString(text) || !isString(delimiter)) return undefined;
        const parts = withPattern(delimiter, '', (regex) => javaSplit(text, regex));
        return parts instanceof FeelError
          ? new FeelError(`Invalid pattern for delimiter '${delimiter}'`)
          : parts;
      }),
    ],
  ],
  [
    'extract',
    [
      builtin(['input', 'pattern'], ([input, pattern]) =>
        isString(input) && isString(pattern)
          ? withPattern(pattern, '', (regex) => [...input.matchAll(regex)].map((m) => m[0]))
          : undefined
      ),
    ],
  ],
  ['trim', [builtin(['string'], ([text]) => (isString(text) ? javaTrim(text) : undefined))]],
  ['uuid', [builtin([], () => uuid7())]],
  [
    'to base64',
    [builtin(['value'], ([text]) => (isString(text) ? base64(utf8(text)) : undefined))],
  ],
  ['is blank', [builtin(['string'], ([text]) => (isString(text) ? isJavaBlank(text) : undefined))]],

  // ContextBuiltinFunctions
  [
    'get entries',
    ['context', 'm'].map((param) =>
      builtin([param], ([context]) => (isContext(context) ? entriesOf(context) : undefined))
    ),
  ],
  ['get value', [getValue(['m', 'key']), getValue(['context', 'key']), getValueByKeys]],
  ['context put', [contextPut, contextPutWithKeys]],
  ['put', [contextPut]],
  [
    'context merge',
    [
      builtin(
        ['contexts'],
        ([contexts]) =>
          isList(contexts) && contexts.every(isContext)
            ? contextOf(contexts.flatMap((c) => c.listed()))
            : null,
        true
      ),
    ],
  ],
  [
    'put all',
    [
      builtin(
        ['contexts'],
        ([contexts]) =>
          isList(contexts) && contexts.every(isContext)
            ? contextOf(contexts.flatMap((c) => c.listed()))
            : null,
        true
      ),
    ],
  ],
  [
    'context',
    [
      builtin(['entries'], ([entries]) => {
        if (!isList(entries)) return null;
        const pairs: [string, Val][] = [];
        for (const entry of entries) {
          if (!isContext(entry) || !entry.entries.has('value')) return null;
          const key = entry.get('key');
          if (!isString(key)) return null;
          pairs.push([key, entry.get('value') as Val]);
        }
        return contextOf(pairs);
      }),
    ],
  ],

  // ConversionBuiltinFunctions
  ...TEMPORAL_BUILTINS,
  ...RANGE_BUILTINS,
  [
    'number',
    [
      builtin(['from'], ([from]) => (isString(from) ? parseNumber(from) : undefined)),
      builtin(['from', 'grouping separator'], ([from, grouping]) => {
        if (!isString(from) || !isString(grouping)) return undefined;
        if (!GROUPING.includes(grouping)) {
          return new FeelError("illegal argument for grouping. Must be one of ' ', ',' or '.'");
        }
        return parseNumber(from.replaceAll(grouping, ''));
      }),
      builtin(['from', 'grouping separator', 'decimal separator'], ([from, grouping, decimal]) => {
        if (!isString(from)) return undefined;
        if (isString(grouping) && isString(decimal)) {
          if (GROUPING.includes(grouping) && DECIMAL.includes(decimal) && grouping !== decimal) {
            return parseNumber(from.replaceAll(grouping, '').replaceAll(decimal, '.'));
          }
          return new FeelError(
            "illegal arguments for grouping or decimal. Must be one of ' ' (grouping only), ',' or '.'"
          );
        }
        if (grouping === null && isString(decimal) && DECIMAL.includes(decimal)) {
          return parseNumber(from.replaceAll(decimal, '.'));
        }
        if (isString(grouping) && decimal === null && GROUPING.includes(grouping)) {
          return parseNumber(from.replaceAll(grouping, ''));
        }
        return undefined;
      }),
    ],
  ],
  [
    'string',
    [
      builtin(['from'], ([from]) => {
        if (from === null) return null;
        return isString(from) ? from : toFeelString(from as Val);
      }),
    ],
  ],
  [
    'from json',
    [
      builtin(['json'], ([json]) => {
        if (json === null) return null;
        if (!isString(json)) return undefined;
        return fromJson(json) ?? new FeelError(`Failed to parse JSON from '${json}'`);
      }),
    ],
  ],
  ['to json', [builtin(['value'], ([value]) => toJson(value as Val))]],
]);

/** The built-ins with this name; throws for a feel-scala built-in not implemented here yet. */
export function builtinsNamed(name: string): readonly FeelFunction[] {
  const found = BUILTINS.get(name);
  if (found) return found;
  if (FEEL_SCALA_BUILTINS.has(name)) {
    throw new NotImplementedError(`The built-in function '${name}' is not implemented yet.`);
  }
  return [];
}
