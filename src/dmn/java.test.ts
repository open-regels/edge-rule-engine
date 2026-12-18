// Values on their way through Operaton's Java side, where no recording shows it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Dec, ZERO } from '../feel/decimal.ts';
import { UnsupportedError } from '../feel/errors.ts';
import { parseExpression } from '../feel/index.ts';
import { FeelRange } from '../feel/range.ts';
import type { Val } from '../feel/values.ts';
import {
  fromRestDate,
  javaString,
  parseJavaDouble,
  restDateString,
  throughJava,
  TypeConversionError,
  typed,
} from './java.ts';

const feel = (source: string): Val => {
  const evaluation = parseExpression(source).evaluate();
  if (!evaluation.ok) throw new Error(evaluation.error);
  return evaluation.value;
};
const text = (value: Val) => (value instanceof Dec ? value.toString() : value);

describe('typed', () => {
  it.each([
    ['integer', '"12"', 'Integer', '12'],
    ['integer', '"-2147483648"', 'Integer', '-2147483648'],
    ['long', '"9223372036854775807"', 'Long', '9223372036854775807'],
    ['long', '2147483648', 'Long', '2147483648'],
    // (long) d of a double at 2^63 or above is Long.MAX_VALUE, whose double is 2^63 again.
    ['long', '9223372036854775808', 'Long', '9223372036854775807'],
    ['double', '1', 'Double', '1.0'],
    ['double', '" 1.5e2d "', 'Double', '150.0'],
    ['boolean', '"TRUE"', 'Boolean', true],
    ['boolean', '"False"', 'Boolean', false],
    ['string', '1.50', 'String', '1.5'],
    ['string', '[1, "a", null]', 'String', '[1, a, null]'],
    ['String', 'true', 'String', 'true'],
    ['string', 'date("2026-01-31")', 'String', '2026-01-31'],
  ])('%s of %s', (typeRef, source, type, value) => {
    const result = typed(typeRef, feel(source));
    expect({ ...result, value: text(result.value) }).toEqual({ type, value });
  });

  it.each([
    ['integer', '1.5'],
    ['integer', '2147483648'],
    ['integer', '1000000000000000000000000000000'],
    ['integer', '"2147483648"'],
    ['integer', '"1.0"'],
    ['integer', 'true'],
    ['long', '1000000000000000000000000000000'],
    ['long', '-1000000000000000000000000000000'],
    ['long', '"9223372036854775808"'],
    ['double', '"one"'],
    ['double', 'true'],
    ['boolean', '"yes"'],
    ['boolean', '1'],
    ['date', '"2026-01-31"'],
    ['date', 'date("2026-01-31")'],
  ])('%s refuses %s, as Operaton does', (typeRef, source) => {
    expect(() => typed(typeRef, feel(source))).toThrow(TypeConversionError);
    expect(() => typed(typeRef, feel(source))).toThrow(`for clause with type '${typeRef}'`);
  });

  it('says what it does not support', () => {
    expect(() => typed('double', 'NaN')).toThrow(UnsupportedError);
    expect(() => typed('double', '-Infinity')).toThrow(UnsupportedError);
    expect(() => typed('string', feel('{a: 1}'))).toThrow(UnsupportedError);
    expect(() => typed('string', feel('function(x) x'))).toThrow(UnsupportedError);
    const range = new FeelRange({ value: ZERO, closed: true }, { value: ZERO, closed: true });
    expect(() => typed('string', range)).toThrow(UnsupportedError);
  });

  it('leaves null, and a value of another type, as they are', () => {
    expect(typed('integer', null)).toEqual({ type: 'Null', value: null });
    expect(typed('list', 'a')).toEqual({ type: null, value: 'a' });
    expect(typed(undefined, 'a')).toEqual({ type: null, value: 'a' });
  });
});

describe('throughJava', () => {
  it('gives null for a number beyond a double', () => {
    expect(throughJava(new Dec('1E+400'))).toBeNull();
  });
});

describe('parseJavaDouble', () => {
  it.each([
    ['1', 1],
    ['-1.5', -1.5],
    ['+.5f', 0.5],
    ['5.D', 5],
    ['1E3', 1000],
    ['-0', -0],
    ['NaN', NaN],
    ['-NaN', NaN],
    ['Infinity', Infinity],
    ['+Infinity', Infinity],
    ['-Infinity', -Infinity],
    ['infinity', undefined],
    ['', undefined],
    ['.', undefined],
    ['1,5', undefined],
    ['1e', undefined],
  ])('reads %j as Double.parseDouble: %d', (source, value) => {
    expect(parseJavaDouble(source)).toBe(value);
  });
});

describe('javaString', () => {
  it('writes numbers as a Long or a Double', () => {
    expect(javaString(new Dec('5.0'))).toBe('5');
    expect(javaString(new Dec('0.0001'))).toBe('1.0E-4');
  });
});

describe('dates in a zone west of Greenwich', () => {
  const saved = process.env['TZ'];
  beforeEach(() => vi.stubEnv('TZ', 'America/New_York'));
  afterEach(() => {
    vi.unstubAllEnvs();
    expect(process.env['TZ']).toBe(saved);
  });

  it('reads and writes the instant at the zone’s offset', () => {
    const date = fromRestDate('2026-01-31T12:00:00.250+0100');
    expect(date?.toString()).toBe('2026-01-31T06:00:00.25');
    expect(restDateString(date as NonNullable<typeof date>)).toBe('2026-01-31T06:00:00.250-0500');
    expect(fromRestDate('2026-07-01T12:00:00.000-0230')?.toString()).toBe('2026-07-01T10:30:00');
  });

  it('refuses a text of another form', () => {
    expect(fromRestDate('2026-01-31')).toBeUndefined();
    expect(fromRestDate('2026-01-31T12:00:00.250Z')).toBeUndefined();
  });

  it('converts a date and time, or its text, to a date', () => {
    const value = (source: string) => String(typed('date', feel(source)).value);
    expect(value('date and time("2026-01-31T12:00:00Z")')).toBe('2026-01-31T07:00:00');
    expect(value('date and time("2026-01-31T12:00:00")')).toBe('2026-01-31T12:00:00');
    // SimpleDateFormat is lenient: the 32nd of January is the 1st of February.
    expect(value('"2026-01-32T12:00:00 and more"')).toBe('2026-02-01T12:00:00');
  });
});
