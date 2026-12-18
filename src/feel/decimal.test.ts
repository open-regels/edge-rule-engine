// Dec against java.math.BigDecimal. Each expected text is Java's own, recorded in
// test/fixtures/java/decimal.json by test/oracle/java-decimal.ts.
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import type { DecimalCase } from '../../test/oracle/java-decimal.ts';
import { ArithmeticError, Dec, javaDoubleString, NumberFormatError } from './decimal.ts';

const cases = JSON.parse(readFileSync('test/fixtures/java/decimal.json', 'utf8')) as DecimalCase[];

function apply({ op, a, b = '0', mode }: DecimalCase): string {
  const x = new Dec(a);
  switch (op) {
    case 'plus':
      return x.plus(new Dec(b)).toString();
    case 'minus':
      return x.minus(new Dec(b)).toString();
    case 'times':
      return x.times(new Dec(b)).toString();
    case 'div':
      return x.div(new Dec(b)).toString();
    case 'rem':
      return x.rem(new Dec(b)).toString();
    case 'pow':
      return x.pow(Number(b)).toString();
    case 'compare':
      return String(x.comparedTo(new Dec(b)));
    case 'setScale':
      return x.setScale(Number(b), mode as 'HALF_UP').toString();
    case 'plain':
      return x.toPlainString();
    case 'text':
      return x.toString();
    case 'int':
      return String(x.intValue());
    case 'precision':
      return String(x.precision());
  }
}

describe('as java.math.BigDecimal', () => {
  it.each(cases.map((c) => ({ ...c, name: [c.op, c.a, c.b, c.mode].filter(Boolean).join(' ') })))(
    '$name',
    (c) => {
      if (c.java === undefined) throw new Error('not recorded');
      if (c.java !== null) expect(apply(c)).toBe(c.java);
      else expect(() => apply(c)).toThrow(c.op === 'text' ? NumberFormatError : ArithmeticError);
    }
  );
});

describe('Dec', () => {
  it('takes only whole numbers that JavaScript holds exactly', () => {
    expect(() => new Dec(1.5)).toThrow(TypeError);
    expect(() => new Dec(2 ** 53)).toThrow(TypeError);
    expect(() => Dec.fromDouble(NaN)).toThrow(NumberFormatError);
  });

  it.each([
    ['2147483647', true],
    ['2147483648', false],
    ['-2147483648', true],
    ['-2147483649', false],
    ['1.0', true],
    ['1.5', false],
  ])('knows whether %s fits an int: %s', (text, fits) => {
    expect(new Dec(text).isValidInt()).toBe(fits);
  });
});

it.each([
  [NaN, 'NaN'],
  [Infinity, 'Infinity'],
  [-Infinity, '-Infinity'],
  [-0, '-0.0'],
  [100, '100.0'],
  [1e7, '1.0E7'],
  [-1.25e-5, '-1.25E-5'],
])('writes the double %d as Java does', (d, text) => {
  expect(javaDoubleString(d)).toBe(text);
});
