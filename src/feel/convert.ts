// Between plain JavaScript values (parsed JSON, as Operaton's Json variables carry them) and FEEL
// values.
import { FeelDate } from './date.ts';
import { Dec, isDec } from './decimal.ts';
import {
  FeelContext,
  FeelFunction,
  isContext,
  isDate,
  isFunction,
  isList,
  type Val,
} from './values.ts';

/**
 * A JavaScript value as FEEL sees it. A number becomes the decimal of its shortest text, as
 * Java's `BigDecimal.valueOf(double)` makes it from a double; a plain object becomes a context.
 * Strings stay strings, also when they look like dates: the PA model converts them with `date(…)`.
 */
export function fromJs(value: unknown): Val {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError(`FEEL has no number ${value}`);
    // A whole number as a Java long or int (scale 0), any other as a Java double (Double.toString).
    return Number.isSafeInteger(value) ? new Dec(value) : Dec.fromDouble(value);
  }
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  if (isDec(value)) return value;
  if (value instanceof FeelDate || value instanceof FeelFunction || value instanceof FeelContext) {
    return value;
  }
  if (Array.isArray(value)) return value.map(fromJs);
  if (typeof value === 'object') {
    return new FeelContext(
      new Map(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, fromJs(v)]))
    );
  }
  throw new TypeError(`FEEL has no value for a ${typeof value}`);
}

/**
 * A FEEL value as plain JavaScript, as Operaton answers it: a number as the nearest double, a date
 * as its ISO text (`2024-02-29`, recorded in test/fixtures/cases/feel-core), a context as an
 * object, a list as an array. A function stays a FeelFunction.
 */
export function toJs(value: Val): unknown {
  if (isDec(value)) return value.toNumber();
  if (isList(value)) return value.map(toJs);
  if (isContext(value)) {
    return Object.fromEntries(value.listed().map(([k, v]) => [k, toJs(v)]));
  }
  if (isDate(value)) return value.toString();
  if (isFunction(value)) return value;
  return value;
}
