// What happens to a value on its way through Operaton's Java side: a decision's result leaves
// FEEL as a Java object (feel-scala's JavaValueMapper), is converted by the decision's typeRef
// (Operaton's DmnDataTypeTransformers), and enters FEEL again when another decision requires it.
import { UnsupportedError } from '../feel/errors.ts';
import { Dec, isDec, javaDoubleString } from '../feel/decimal.ts';
import { FeelDateTime, FeelLocalDateTime, FeelTime } from '../feel/temporal.ts';
import {
  FeelContext,
  isContext,
  isDate,
  isDateTime,
  isFunction,
  isList,
  isLocalDateTime,
  isTemporal,
  isTime,
  type Val,
} from '../feel/values.ts';
import { systemZone } from '../feel/zones.ts';

/** The Java type a typed value has, as Operaton's REST API names it. */
export type JavaType = 'Null' | 'String' | 'Boolean' | 'Integer' | 'Long' | 'Double' | 'Date';

/**
 * A decision's output: its value, and its type when the decision's typeRef gave it one. `type`
 * is null for an untyped value, as Operaton's REST API writes it.
 */
export interface TypedValue {
  readonly type: JavaType | null;
  readonly value: Val;
}

/** The typeRefs Operaton converts (DefaultDataTypeTransformerRegistry); others leave the value. */
const TRANSFORMS = ['string', 'boolean', 'integer', 'long', 'double', 'date'] as const;
type Transform = (typeof TRANSFORMS)[number];

export class TypeConversionError extends Error {
  override readonly name = 'TypeConversionError';
}

const LONG_MIN = -(2n ** 63n);
const LONG_MAX = 2n ** 63n - 1n;
const INT_MIN = -(2n ** 31n);
const INT_MAX = 2n ** 31n - 1n;

const inRange = (n: bigint, min: bigint, max: bigint) => n >= min && n <= max;

/** A double entering FEEL: the decimal of its text, as Scala's `BigDecimal(d)`. */
function fromDouble(d: number): Val {
  return Number.isFinite(d) ? Dec.fromDouble(d) : null;
}

/**
 * A FEEL value after a trip through Java: a whole number that fits a long stays exact, any other
 * number becomes the nearest double; a context keeps its entries but loses its functions; a time
 * becomes a Java OffsetTime and loses its zone.
 */
export function throughJava(value: Val): Val {
  if (isDec(value)) return value.isValidLong() ? value.trunc() : fromDouble(value.toNumber());
  if (isTime(value)) return value.zone ? new FeelTime(value.local, value.offset) : value;
  if (isList(value)) return value.map(throughJava);
  if (isContext(value)) {
    return new FeelContext(new Map([...value.entries].map(([k, v]) => [k, throughJava(v)])));
  }
  return value;
}

/** A decision's result, converted as its variable's typeRef says. */
export function typed(typeRef: string | undefined, result: Val): TypedValue {
  if (result === null) return { type: 'Null', value: null };
  const value = throughJava(result);
  const transform = typeRef?.toLowerCase();
  if (!TRANSFORMS.includes(transform as Transform)) return { type: null, value };
  try {
    return convert(transform as Transform, value);
  } catch (error) {
    if (!(error instanceof TypeConversionError)) throw error;
    throw new TypeConversionError(
      `Invalid value '${javaString(value)}' for clause with type '${typeRef ?? ''}'.`
    );
  }
}

function convert(transform: Transform, value: Val): TypedValue {
  const invalid = () => new TypeConversionError();
  switch (transform) {
    case 'string':
      return { type: 'String', value: javaString(value) };
    case 'boolean':
      if (typeof value === 'boolean') return { type: 'Boolean', value };
      if (typeof value === 'string' && /^(true|false)$/i.test(value)) {
        return { type: 'Boolean', value: value.toLowerCase() === 'true' };
      }
      throw invalid();
    case 'integer':
    case 'long': {
      const [min, max] = transform === 'integer' ? [INT_MIN, INT_MAX] : [LONG_MIN, LONG_MAX];
      const type = transform === 'integer' ? 'Integer' : 'Long';
      if (typeof value === 'string') {
        if (!/^[+-]?\d+$/.test(value)) throw invalid();
        const n = BigInt(value);
        if (!inRange(n, min, max)) throw invalid();
        return { type, value: new Dec(n) };
      }
      if (!isDec(value)) throw invalid();
      // Operaton checks `d == (int) d` (or `(long) d`) on the number's double value, so a
      // number outside the range fails, and a whole long passes with its exact value.
      if (value.isValidLong()) {
        const n = value.toBigInt();
        if (inRange(n, min, max)) return { type, value };
        if (transform === 'long') return { type, value };
        throw invalid();
      }
      const d = value.toNumber();
      if (!Number.isInteger(d)) throw invalid();
      const n = BigInt(d);
      const saturated = n < min ? min : n > max ? max : n;
      if (Number(saturated) !== d) throw invalid();
      return { type, value: new Dec(saturated) };
    }
    case 'double': {
      if (isDec(value)) return { type: 'Double', value: fromDouble(value.toNumber()) };
      if (typeof value === 'string') {
        const d = parseJavaDouble(value);
        if (d === undefined) throw invalid();
        if (!Number.isFinite(d)) {
          throw new UnsupportedError(`A typeRef 'double' giving ${d} is not supported`);
        }
        return { type: 'Double', value: fromDouble(d) };
      }
      throw invalid();
    }
    case 'date':
      return { type: 'Date', value: javaDate(value) };
  }
}

/**
 * DateDataTypeTransformer: a java.util.Date is an instant, which enters FEEL as the local
 * date-time at the server's zone; on this side, the zone the engine runs in. A date, a time or a
 * duration cannot become one.
 */
function javaDate(value: Val): FeelLocalDateTime {
  const zone = systemZone();
  if (isLocalDateTime(value)) return FeelDateTime.ofLocal(value, zone).local;
  if (isDateTime(value)) return value.withZoneSameInstant(zone).local;
  if (typeof value === 'string') {
    const local = simpleDateFormat(value);
    if (local) return FeelDateTime.ofLocal(local, zone).local;
  }
  throw new TypeConversionError();
}

/**
 * `new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss").parse`: lenient, so a field beyond its range
 * carries into the next, and text after the seconds is ignored.
 */
function simpleDateFormat(text: string): FeelLocalDateTime | undefined {
  const match = /^(\d+)-(\d+)-(\d+)T(\d+):(\d+):(\d+)/.exec(text);
  if (!match) return undefined;
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number) as number[];
  const date = new Date(0);
  date.setUTCFullYear(year as number, (month as number) - 1, day as number);
  date.setUTCHours(hour as number, minute as number, second as number, 0);
  return FeelLocalDateTime.ofEpochSecond(date.getTime() / 1000, 0);
}

/**
 * A Date as Operaton's REST API writes it: `yyyy-MM-dd'T'HH:mm:ss.SSSZ`, at the offset of the
 * zone the engine runs in.
 */
export function restDateString(value: FeelLocalDateTime): string {
  const dateTime = FeelDateTime.ofLocal(value, systemZone());
  const local = dateTime.local;
  const millis = String(Math.floor(local.time.nano / 1_000_000)).padStart(3, '0');
  const offset = Math.abs(dateTime.offset);
  const pad = (n: number) => String(n).padStart(2, '0');
  const zone = `${dateTime.offset < 0 ? '-' : '+'}${pad(Math.floor(offset / 3600))}${pad(Math.floor(offset / 60) % 60)}`;
  return `${local.date.toString()}T${pad(local.time.hour)}:${pad(local.time.minute)}:${pad(local.time.second)}.${millis}${zone}`;
}

/**
 * A REST Date input, `yyyy-MM-dd'T'HH:mm:ss.SSSZ`: the instant, as the local date-time at the zone
 * the engine runs in (feel-scala maps a java.util.Date to a LocalDateTime at the system zone).
 */
export function fromRestDate(text: string): FeelLocalDateTime | undefined {
  const match =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{3})([+-])(\d{2})(\d{2})$/.exec(text);
  if (!match) return undefined;
  const [y, mo, d, h, mi, s, ms, sign, oh, om] = match.slice(1) as string[];
  const local = simpleDateFormat(`${y}-${mo}-${d}T${h}:${mi}:${s}`) as FeelLocalDateTime;
  const offset = (sign === '-' ? -1 : 1) * (Number(oh) * 3600 + Number(om) * 60);
  return FeelDateTime.ofInstant(local.epochSecond - offset, Number(ms) * 1_000_000, systemZone())
    .local;
}

/** `Double.parseDouble`, without hexadecimal notation; undefined where Java throws. */
export function parseJavaDouble(text: string): number | undefined {
  const trimmed = javaTrim(text);
  const match = /^([+-]?)(?:(NaN)|(Infinity)|((?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)[fFdD]?)$/.exec(
    trimmed
  );
  if (!match) return undefined;
  const negative = match[1] === '-';
  if (match[2]) return NaN;
  if (match[3]) return negative ? -Infinity : Infinity;
  const d = Number(match[4]);
  return negative ? -d : d;
}

/** Java's `String.trim`: removes every character up to U+0020 from both ends. */
export function javaTrim(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && text.charCodeAt(start) <= 0x20) start++;
  while (end > start && text.charCodeAt(end - 1) <= 0x20) end--;
  return text.slice(start, end);
}

/** `String.valueOf` of the Java object a value is. */
export function javaString(value: Val): string {
  if (value === null) return 'null';
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return String(value);
  if (isDec(value)) {
    return value.isValidLong() ? value.toBigInt().toString() : javaDoubleString(value.toNumber());
  }
  if (isDate(value)) return value.toString();
  if (isTemporal(value)) return value.toJavaString();
  if (isList(value)) return `[${value.map(javaString).join(', ')}]`;
  if (isContext(value) || isFunction(value)) {
    throw new UnsupportedError(
      'Converting a context or a function to a string (Java Map.toString) is not supported'
    );
  }
  throw new UnsupportedError('Converting this value to a string is not supported');
}
