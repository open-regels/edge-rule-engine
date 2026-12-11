// Built-in functions, each as feel-scala 1.21.1 defines it (impl/builtin/*.scala). A built-in
// whose arguments do not fit answers "Illegal arguments", which the invocation turns into null.
//
// Phase 2 implements the built-ins the first model needs; the rest follow in phase 4
// (docs/plan.md). Invoking one of feel-scala's built-ins that is not implemented yet is an
// error of this engine, never a silent null: Operaton answers null only for a name it does not
// know at all.
import { FeelDate } from './date.ts';
import { Dec, isDec, type Rounding } from './decimal.ts';
import {
  compareValues,
  FeelContext,
  FeelError,
  FeelFunction,
  isComparable,
  isContext,
  isDate,
  isFunction,
  isList,
  type Result,
  sameValue,
  show,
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

function listOfNumbers(list: Val[]): Dec[] | FeelError {
  const bad = list.find((item) => !isDec(item));
  return bad === undefined
    ? (list as Dec[])
    : new FeelError(`expected number but found '${show(bad)}'`);
}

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

/** Rounds to `scale` decimals; a negative scale rounds to tens, hundreds, … (setScale). */
function round(n: Dec, scale: Dec, mode: Rounding): Val {
  const s = scale.trunc().toNumber();
  return s >= 0 ? n.toDecimalPlaces(s, mode) : n.toNearest(new Dec(10).pow(-s), mode);
}

function rounding(mode: Rounding) {
  return builtin(['n', 'scale'], ([n, scale]) =>
    isDec(n) && isDec(scale) ? round(n, scale, mode) : undefined
  );
}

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
    if (error instanceof FeelError) {
      return new FeelError(`fail to sort list by given precedes function: ${error.message}`);
    }
    throw error;
  }
}

function flatten(list: Val[]): Val[] {
  return list.flatMap((item) => (isList(item) ? flatten(item) : [item]));
}

const isListOfStrings = (list: Val[]) => list.every((item) => typeof item === 'string');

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
  return contextPutPath(context, keys as string[], value as Val);
});

const BUILTINS: ReadonlyMap<string, readonly FeelFunction[]> = new Map<string, FeelFunction[]>([
  // BooleanBuiltinFunctions
  ['not', [builtin(['negand'], ([b]) => (typeof b === 'boolean' ? !b : null))]],

  // ListBuiltinFunctions
  ['count', [builtin(['list'], ([list]) => (isList(list) ? num(list.length) : undefined))]],
  ['min', [extreme((order) => order < 0)]],
  ['max', [extreme((order) => order > 0)]],
  [
    'sum',
    [
      builtin(
        ['list'],
        ([list]) => {
          if (!isList(list)) return undefined;
          if (list.length === 0) return null;
          const numbers = listOfNumbers(list);
          if (numbers instanceof FeelError) return numbers;
          return numbers.reduce((total, n) => total.plus(n), new Dec(0));
        },
        true
      ),
    ],
  ],
  [
    'list contains',
    [
      builtin(['list', 'element'], ([list, element]) =>
        isList(list) ? list.some((item) => sameValue(item, element as Val)) : undefined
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

  // ContextBuiltinFunctions
  [
    'context put',
    [
      builtin(['context', 'key', 'value'], ([context, key, value]) => {
        if (isContext(context) && typeof key === 'string') return context.put(key, value as Val);
        if (isContext(context) && isList(key))
          return contextPutWithKeys.invoke([context, key, value as Val]);
        return undefined;
      }),
      contextPutWithKeys,
    ],
  ],

  // ConversionBuiltinFunctions
  [
    'date',
    [
      builtin(['from'], ([from]) => {
        if (typeof from === 'string') {
          return FeelDate.parse(from) ?? new FeelError(`Failed to parse date from '${from}'`);
        }
        if (isDate(from)) return from;
        return undefined;
      }),
      builtin(['year', 'month', 'day'], ([year, month, day]) => {
        if (!isDec(year) || !isDec(month) || !isDec(day)) return undefined;
        const [y, m, d] = [year, month, day].map((n) => n.trunc().toNumber()) as [
          number,
          number,
          number,
        ];
        return (
          FeelDate.of(y, m, d) ??
          new FeelError(`Failed to parse date from: year=${year}, month=${month}, day=${day}`)
        );
      }),
    ],
  ],

  // NumericBuiltinFunctions
  [
    'abs',
    ['number', 'n'].map((param) => builtin([param], ([n]) => (isDec(n) ? n.abs() : undefined))),
  ],
  ['round half up', [rounding(Dec.ROUND_HALF_UP)]],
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
