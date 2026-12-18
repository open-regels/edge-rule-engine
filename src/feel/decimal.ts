// FEEL numbers as feel-scala computes them: Scala BigDecimal over java.math.BigDecimal, with
// MathContext.DECIMAL128 (34 significant digits, half even). A number is an exact unscaled
// integer and a scale, as in Java, because the scale shows: `string(1.50)` is "1.50",
// `string(sqrt(4))` is "2.0" and `string(round half up(1234.5, -2))` is "1.2E+3" (recorded in
// test/fixtures/cases/feel-builtins). Each operation follows the JDK 17 method feel-scala calls.

/** An exception Java throws inside an operation; it fails the whole evaluation, as in Operaton. */
export class JavaException extends Error {
  override readonly name: string = 'JavaException';
}

/** java.lang.ArithmeticException. */
export class ArithmeticError extends JavaException {
  override readonly name = 'ArithmeticError';
}

/** java.lang.NumberFormatException. */
export class NumberFormatError extends JavaException {
  override readonly name = 'NumberFormatError';
}

export type RoundingMode =
  'UP' | 'DOWN' | 'CEILING' | 'FLOOR' | 'HALF_UP' | 'HALF_DOWN' | 'HALF_EVEN' | 'UNNECESSARY';

export const ROUNDING_MODES: readonly RoundingMode[] = [
  'UP',
  'DOWN',
  'CEILING',
  'FLOOR',
  'HALF_UP',
  'HALF_DOWN',
  'HALF_EVEN',
  'UNNECESSARY',
];

/** MathContext.DECIMAL128. */
const PRECISION = 34;
const NUMBER = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/;
const INT_MIN = -(2n ** 31n);
const INT_MAX = 2n ** 31n - 1n;
const LONG_MIN = -(2n ** 63n);
const LONG_MAX = 2n ** 63n - 1n;

const TEN_POWERS: bigint[] = [];
function tenPow(n: number): bigint {
  if (n < 64) return (TEN_POWERS[n] ??= 10n ** BigInt(n));
  return 10n ** BigInt(n);
}

const abs = (n: bigint) => (n < 0n ? -n : n);

function digitCount(n: bigint): number {
  return n === 0n ? 1 : abs(n).toString().length;
}

function trailingZeros(n: bigint): number {
  if (n === 0n) return 0;
  const text = abs(n).toString();
  return text.length - text.replace(/0+$/, '').length;
}

/**
 * Divides `n` by the positive `divisor` and rounds; `sticky` says the true value lies a little
 * beyond `n` (digits already dropped that were not zero), as Java's divide tracks it.
 */
function divideAndRound(n: bigint, divisor: bigint, mode: RoundingMode, sticky = false): bigint {
  const negative = n < 0n;
  const magnitude = abs(n);
  let q = magnitude / divisor;
  const r = magnitude % divisor;
  if (r !== 0n || sticky) {
    const twice = 2n * r;
    const half = twice < divisor ? -1 : twice > divisor ? 1 : sticky ? 1 : 0;
    const up = (() => {
      switch (mode) {
        case 'UP':
          return true;
        case 'DOWN':
          return false;
        case 'CEILING':
          return !negative;
        case 'FLOOR':
          return negative;
        case 'HALF_UP':
          return half >= 0;
        case 'HALF_DOWN':
          return half > 0;
        case 'HALF_EVEN':
          return half > 0 || (half === 0 && q % 2n === 1n);
        case 'UNNECESSARY':
          throw new ArithmeticError('Rounding necessary');
      }
    })();
    if (up) q += 1n;
  }
  return negative ? -q : q;
}

export class Dec {
  /** The digits, without the decimal point. */
  readonly unscaled: bigint;
  /** How many of the digits are behind the decimal point; negative for trailing zeros. */
  readonly scale: number;
  /**
   * The precision its arithmetic rounds to (Scala keeps a MathContext with each BigDecimal): 34,
   * or more for a number read from text with more digits, which Scala's `BigDecimal(String)`
   * keeps exact. An operation takes the precision of its left operand.
   */
  readonly mc: number;

  /** A number from its text (Scala's BigDecimal(String)), an integer, or unscaled digits and a scale. */
  constructor(value: string | number | bigint, scale = 0, mc = PRECISION) {
    this.mc = mc;
    if (typeof value === 'bigint') {
      this.unscaled = value;
      this.scale = scale;
    } else if (typeof value === 'number') {
      if (!Number.isSafeInteger(value)) {
        throw new TypeError(`new Dec(${value}): use Dec.fromDouble for a double`);
      }
      this.unscaled = BigInt(value);
      this.scale = 0;
    } else {
      const parsed = Dec.parse(value);
      if (!parsed) throw new NumberFormatError(`Character array is not a valid decimal: ${value}`);
      this.unscaled = parsed.unscaled;
      this.scale = parsed.scale;
      this.mc = parsed.mc;
    }
  }

  /** Java's BigDecimal(String): sign, digits with a decimal point, an exponent; null otherwise. */
  static parse(text: string): Dec | null {
    const match = NUMBER.exec(text);
    if (!match) return null;
    const [, sign = '', whole = '', fraction = '', exponent = '0'] = match;
    if (whole === '' && fraction === '') return null;
    // Java reads the exponent as an int of its own, before it computes the scale.
    if (Number(exponent) > 2 ** 31 - 1) return null;
    const scale = fraction.length - Number(exponent);
    if (!Number.isSafeInteger(scale) || scale > 2 ** 31 - 1 || scale < -(2 ** 31)) return null;
    const digits = BigInt(whole + fraction);
    return new Dec(sign === '-' ? -digits : digits, scale, Math.max(PRECISION, digitCount(digits)));
  }

  /**
   * A double as Scala's BigDecimal.decimal(d) makes it: from Java's Double.toString, so 4.0
   * keeps its scale of 1. NaN and infinity throw NumberFormatException, as there.
   */
  static fromDouble(d: number): Dec {
    if (!Number.isFinite(d)) throw new NumberFormatError(`Infinite or NaN: ${d}`);
    return new Dec(javaDoubleString(d));
  }

  // arithmetic, each as the java.math.BigDecimal method with MathContext.DECIMAL128

  plus(value: Dec | number): Dec {
    const other = toDec(value);
    const scale = Math.max(this.scale, other.scale);
    const sum = this.rescaled(scale) + other.rescaled(scale);
    return round(sum, scale, this.mc);
  }

  minus(value: Dec | number): Dec {
    return this.plus(toDec(value).neg());
  }

  times(other: Dec): Dec {
    return round(this.unscaled * other.unscaled, this.scale + other.scale, this.mc);
  }

  /** divide(divisor, mc): 34 digits; an exact quotient keeps the scale closest to the preferred one. */
  div(divisor: Dec, precision = this.mc, mode: RoundingMode = 'HALF_EVEN'): Dec {
    if (divisor.unscaled === 0n) {
      throw new ArithmeticError(this.unscaled === 0n ? 'Division undefined' : 'Division by zero');
    }
    const preferred = this.scale - divisor.scale;
    if (this.unscaled === 0n) return new Dec(0n, clampScale(preferred), this.mc);
    // q = (a / b) · 10^-(scale), with at least precision + 1 digits (the shift guarantees it).
    const shift = precision + digitCount(divisor.unscaled) - digitCount(this.unscaled) + 1;
    const dividend = shift >= 0 ? this.unscaled * tenPow(shift) : this.unscaled;
    const by = shift >= 0 ? divisor.unscaled : divisor.unscaled * tenPow(-shift);
    let q = dividend / by;
    const remainder = dividend % by;
    let scale = preferred + shift;
    let exact = remainder === 0n;
    const drop = digitCount(q) - precision;
    const factor = tenPow(drop);
    if (q % factor !== 0n) exact = false;
    q = divideAndRound(q, factor, mode, remainder !== 0n);
    scale -= drop;
    if (digitCount(q) > precision) {
      // Rounding carried into a new digit: 99…9 became 100…0.
      q /= 10n;
      scale -= 1;
    }
    if (exact) return stripZerosToScale(q, scale, preferred, this.mc);
    return new Dec(q, scale, this.mc);
  }

  /** remainder(divisor, mc): this − trunc(this / divisor) · divisor, with Java's scale. */
  rem(divisor: Dec): Dec {
    if (divisor.unscaled === 0n) {
      throw new ArithmeticError(this.unscaled === 0n ? 'Division undefined' : 'Division by zero');
    }
    const preferred = this.scale - divisor.scale;
    let quotientScale: number;
    let quotient: bigint; // the integral quotient, at scale 0
    if (this.compareMagnitude(divisor) < 0) {
      quotient = 0n;
      quotientScale = preferred;
    } else {
      const k = divisor.scale - this.scale;
      quotient =
        k >= 0
          ? (this.unscaled * tenPow(k)) / divisor.unscaled
          : this.unscaled / (divisor.unscaled * tenPow(-k));
      if (digitCount(quotient) > this.mc) throw new ArithmeticError('Division impossible');
      const room = this.mc - digitCount(quotient);
      if (preferred > 0 && room > 0) quotientScale = Math.min(room, preferred);
      else quotientScale = preferred < 0 ? -Math.min(trailingZeros(quotient), -preferred) : 0;
    }
    const productScale = quotientScale + divisor.scale;
    const quotientUnscaled =
      quotientScale >= 0 ? quotient * tenPow(quotientScale) : quotient / tenPow(-quotientScale);
    const scale = Math.max(this.scale, productScale);
    const product = quotientUnscaled * divisor.unscaled * tenPow(scale - productScale);
    return new Dec(this.rescaled(scale) - product, scale, this.mc);
  }

  /** pow(n, mc): ANSI X3.274-1996, as java.math.BigDecimal computes it. */
  pow(n: number): Dec {
    if (n < -999999999 || n > 999999999) throw new ArithmeticError('Invalid operation');
    if (n === 0) return new Dec(1n, 0, this.mc);
    const magnitude = Math.abs(n);
    const work = this.mc + String(magnitude).length + 1;
    let acc = new Dec(1n);
    let seen = false;
    for (let bit = 30; bit >= 0; bit--) {
      if ((magnitude >> bit) & 1) {
        seen = true;
        acc = round(acc.unscaled * this.unscaled, acc.scale + this.scale, work);
      }
      if (bit === 0) break;
      if (seen) acc = round(acc.unscaled * acc.unscaled, acc.scale * 2, work);
    }
    if (n < 0) acc = new Dec(1n).div(acc, work);
    return round(acc.unscaled, acc.scale, this.mc);
  }

  neg(): Dec {
    return new Dec(-this.unscaled, this.scale, this.mc);
  }

  abs(): Dec {
    return this.unscaled < 0n ? this.neg() : this;
  }

  /** setScale(scale, mode); throws for UNNECESSARY when digits would be lost. */
  setScale(scale: number, mode: RoundingMode): Dec {
    if (scale >= this.scale) {
      return new Dec(this.unscaled * tenPow(scale - this.scale), scale, this.mc);
    }
    return new Dec(divideAndRound(this.unscaled, tenPow(this.scale - scale), mode), scale, this.mc);
  }

  // comparison

  comparedTo(other: Dec): number {
    const scale = Math.max(this.scale, other.scale);
    const a = this.rescaled(scale);
    const b = other.rescaled(scale);
    return a < b ? -1 : a > b ? 1 : 0;
  }

  private compareMagnitude(other: Dec): number {
    return this.abs().comparedTo(other.abs());
  }

  eq(other: Dec | number): boolean {
    return this.comparedTo(toDec(other)) === 0;
  }
  lt(other: Dec | number): boolean {
    return this.comparedTo(toDec(other)) < 0;
  }
  lte(other: Dec | number): boolean {
    return this.comparedTo(toDec(other)) <= 0;
  }
  gt(other: Dec | number): boolean {
    return this.comparedTo(toDec(other)) > 0;
  }
  gte(other: Dec | number): boolean {
    return this.comparedTo(toDec(other)) >= 0;
  }

  isZero(): boolean {
    return this.unscaled === 0n;
  }

  isNegative(): boolean {
    return this.unscaled < 0n;
  }

  /** Scala's isWhole: no digits that are not zero behind the decimal point. */
  isInteger(): boolean {
    return this.scale <= 0 || this.unscaled % tenPow(this.scale) === 0n;
  }

  // conversion

  /** The integral part (toBigInteger). */
  toBigInt(): bigint {
    return this.scale <= 0
      ? this.unscaled * tenPow(-this.scale)
      : this.unscaled / tenPow(this.scale);
  }

  /** The integral part, scale 0. */
  trunc(): Dec {
    return new Dec(this.toBigInt());
  }

  /** Java's intValue: the integral part, cut to 32 bits. */
  intValue(): number {
    return Number(BigInt.asIntN(32, this.toBigInt()));
  }

  isValidInt(): boolean {
    const n = this.toBigInt();
    return this.isInteger() && n >= INT_MIN && n <= INT_MAX;
  }

  /** Scala's isValidLong: whole, and within a long. */
  isValidLong(): boolean {
    const n = this.toBigInt();
    return this.isInteger() && n >= LONG_MIN && n <= LONG_MAX;
  }

  /** doubleValue: the nearest double. */
  toNumber(): number {
    return Number(this.toString());
  }

  /** The number of significant digits (precision). */
  precision(): number {
    return digitCount(this.unscaled);
  }

  /** Java's BigDecimal.toString: plain, or in E notation for a negative scale or a tiny number. */
  toString(): string {
    const digits = abs(this.unscaled).toString();
    const sign = this.unscaled < 0n ? '-' : '';
    const adjusted = -this.scale + (digits.length - 1);
    if (this.scale >= 0 && adjusted >= -6) {
      if (this.scale === 0) return sign + digits;
      if (digits.length > this.scale) {
        const point = digits.length - this.scale;
        return `${sign}${digits.slice(0, point)}.${digits.slice(point)}`;
      }
      return `${sign}0.${'0'.repeat(this.scale - digits.length)}${digits}`;
    }
    const mantissa = digits.length > 1 ? `${digits[0] ?? ''}.${digits.slice(1)}` : digits;
    return `${sign}${mantissa}E${adjusted >= 0 ? '+' : ''}${adjusted}`;
  }

  /** Java's toPlainString: never in E notation. */
  toPlainString(): string {
    if (this.scale <= 0) return (this.unscaled * tenPow(-this.scale)).toString();
    const digits = abs(this.unscaled)
      .toString()
      .padStart(this.scale + 1, '0');
    const sign = this.unscaled < 0n ? '-' : '';
    const point = digits.length - this.scale;
    return `${sign}${digits.slice(0, point)}.${digits.slice(point)}`;
  }

  /** The unscaled digits at a larger scale. */
  private rescaled(scale: number): bigint {
    return this.unscaled * tenPow(scale - this.scale);
  }
}

const toDec = (n: Dec | number) => (typeof n === 'number' ? new Dec(n) : n);

function clampScale(scale: number): number {
  return Math.max(-(2 ** 31), Math.min(2 ** 31 - 1, scale));
}

/** doRound: to `precision` significant digits, half even. */
function round(unscaled: bigint, scale: number, precision: number): Dec {
  let u = unscaled;
  let s = scale;
  let drop = digitCount(u) - precision;
  while (drop > 0) {
    u = divideAndRound(u, tenPow(drop), 'HALF_EVEN');
    s -= drop;
    drop = digitCount(u) - precision;
  }
  return new Dec(u, s, precision);
}

/** Removes trailing zeros while the scale stays above `preferred`. */
function stripZerosToScale(unscaled: bigint, scale: number, preferred: number, mc: number): Dec {
  let u = unscaled;
  let s = scale;
  while (s > preferred && u !== 0n && u % 10n === 0n) {
    u /= 10n;
    s -= 1;
  }
  return new Dec(u, s, mc);
}

export function isDec(value: unknown): value is Dec {
  return value instanceof Dec;
}

export const ZERO = new Dec(0n);

/**
 * Java's Double.toString: plain between 10^-3 and 10^7, otherwise `d.dddE±n`, always with a
 * decimal point. It takes the shortest digits that identify the double, as Java does since JDK
 * 19; Java 17, which Operaton 2.1.5's image runs, prints more digits for a few rare doubles.
 */
export function javaDoubleString(d: number): string {
  if (Number.isNaN(d)) return 'NaN';
  if (!Number.isFinite(d)) return d > 0 ? 'Infinity' : '-Infinity';
  if (d === 0) return Object.is(d, -0) ? '-0.0' : '0.0';
  const sign = d < 0 ? '-' : '';
  const magnitude = Math.abs(d);
  if (magnitude >= 1e-3 && magnitude < 1e7) {
    const plain = String(magnitude);
    return sign + (plain.includes('.') ? plain : `${plain}.0`);
  }
  const [mantissa = '', exponent = '0'] = magnitude.toExponential().split('e');
  const digits = mantissa.replace('.', '');
  return `${sign}${digits[0] ?? ''}.${digits.slice(1) || '0'}E${Number(exponent)}`;
}
