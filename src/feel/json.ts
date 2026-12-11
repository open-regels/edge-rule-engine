// JSON as feel-scala's `from json` and `to json` read and write it, with Jackson: a whole number
// stays exact (int, long or BigInteger), any other number is read as a double; written, a number
// keeps BigDecimal's text and a context lists its entries as feel-scala does.
import { Dec, isDec } from './decimal.ts';
import {
  FeelContext,
  isContext,
  isDate,
  isDateTime,
  isDaysTime,
  isFunction,
  isList,
  isRange,
  show,
  isLocalDateTime,
  isLocalTime,
  isTime,
  isYearsMonths,
  type Val,
} from './values.ts';

/** The third argument JSON.parse gives a reviver where the engine supports source text access. */
interface ReviverContext {
  source?: string;
}

const WHOLE = /^-?\d+$/;

/** A JSON number as Jackson reads it: exact when whole, else a double (null when infinite). */
function jsonNumber(value: number, source: string | undefined): Dec | null {
  // Without source text access (older engines), a whole number beyond 2^53 is already rounded.
  if (source !== undefined && WHOLE.test(source)) return new Dec(BigInt(source));
  if (source === undefined && Number.isSafeInteger(value)) return new Dec(value);
  return Number.isFinite(value) ? Dec.fromDouble(value) : null;
}

/**
 * Parses JSON into FEEL values; `order` reorders an object's keys, for a Java map that lists them
 * in its own order. Undefined when the text is not JSON.
 */
export function fromJson(
  text: string,
  order: (keys: string[]) => string[] = (keys) => keys
): Val | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text, function (_key, value: unknown, context?: ReviverContext) {
      return typeof value === 'number' ? jsonNumber(value, context?.source) : value;
    });
  } catch {
    return undefined;
  }
  const toVal = (value: unknown): Val => {
    if (value === null || isDec(value)) return value;
    if (typeof value === 'string' || typeof value === 'boolean') return value;
    if (Array.isArray(value)) return value.map(toVal);
    const object = value as Record<string, unknown>;
    return new FeelContext(
      new Map(order(Object.keys(object)).map((key) => [key, toVal(object[key])]))
    );
  };
  return toVal(parsed);
}

/** A JSON string as Jackson writes it: short escapes, other control characters as \u00XX. */
function jsonString(text: string): string {
  let out = '"';
  for (const char of text) {
    const code = char.charCodeAt(0);
    if (char === '"') out += '\\"';
    else if (char === '\\') out += '\\\\';
    else if (char === '\n') out += '\\n';
    else if (char === '\r') out += '\\r';
    else if (char === '\t') out += '\\t';
    else if (char === '\b') out += '\\b';
    else if (char === '\f') out += '\\f';
    else if (code < 0x20) out += `\\u${code.toString(16).toUpperCase().padStart(4, '0')}`;
    else out += char;
  }
  return `${out}"`;
}

/** `to json`. */
export function toJson(value: Val): string {
  if (value === null) return 'null';
  if (typeof value === 'string') return jsonString(value);
  if (typeof value === 'boolean') return String(value);
  if (isDec(value)) return value.toString();
  if (isDate(value) || isLocalTime(value) || isLocalDateTime(value)) {
    return jsonString(value.toString());
  }
  if (isTime(value)) return jsonString(value.isoString());
  if (isDateTime(value)) return jsonString(value.zonedString());
  if (isYearsMonths(value) || isDaysTime(value)) return jsonString(value.toJavaString());
  if (isList(value)) return `[${value.map(toJson).join(',')}]`;
  if (isContext(value)) {
    return `{${value
      .listed()
      .map(([key, v]) => `${jsonString(key)}:${toJson(v)}`)
      .join(',')}}`;
  }
  if (isFunction(value)) return jsonString(`function(${value.params.join(', ')})`);
  if (isRange(value)) return jsonString(value.toString(show));
  return 'null';
}
