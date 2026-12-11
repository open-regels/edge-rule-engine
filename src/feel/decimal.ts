import DecimalModule from 'decimal.js';

// decimal.js's ES module exports the class as its default, but its type declarations describe a
// CommonJS module, so TypeScript (NodeNext) types the default import as the whole module. The
// class is the runtime value; this gives it its own type.
const Decimal = DecimalModule as unknown as typeof DecimalModule.Decimal;
type Decimal = DecimalModule.Decimal;

/** A rounding mode, e.g. `Dec.ROUND_HALF_UP`. */
export type Rounding = DecimalModule.Decimal.Rounding;

/**
 * FEEL numbers, as feel-scala computes them: Scala `BigDecimal` with `MathContext.DECIMAL128`,
 * so every sum, difference, product and quotient is rounded to 34 significant digits, half even.
 * `toString` never switches to scientific notation.
 */
export const Dec = Decimal.clone({
  precision: 34,
  rounding: Decimal.ROUND_HALF_EVEN,
  toExpNeg: -9e15,
  toExpPos: 9e15,
});

export type Dec = Decimal;

export function isDec(value: unknown): value is Dec {
  return Decimal.isDecimal(value);
}
