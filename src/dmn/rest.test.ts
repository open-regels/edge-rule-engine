// The REST adapter's requests and errors. Its answers are tested against Operaton's recorded ones
// (test/fixtures-replay.test.ts).
import { describe, expect, it } from 'vitest';

import { UnsupportedError } from '../feel/compile.ts';
import { javaDoubleString } from '../feel/decimal.ts';
import { fromJsonText } from './json.ts';
import { parseDmn } from './model.ts';
import { evaluateRest, RestError } from './rest.ts';

const dmn = parseDmn(
  '<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="m">' +
    '<decision id="echo"><variable name="out"/><literalExpression><text>v</text></literalExpression></decision>' +
    '</definitions>'
);

const rest = (variable: { type?: string | null; value?: unknown }) =>
  evaluateRest(dmn, 'echo', { v: variable });

describe('evaluateRest', () => {
  it('answers as Operaton does', () => {
    expect(rest({ type: 'Json', value: '{"a": [1, 2.5]}' })).toEqual([
      { out: { type: null, value: { a: [1, 2.5] }, valueInfo: null } },
    ]);
    expect(rest({ type: 'Null', value: null })).toEqual([
      { out: { type: 'Null', value: null, valueInfo: {} } },
    ]);
  });

  it('reads type names as Operaton does: the first letter in either case', () => {
    expect(rest({ type: 'string', value: 'x' })[0]?.['out']?.value).toBe('x');
    expect(() => rest({ type: 'STRING', value: 'x' })).toThrow("Unsupported value type 'STRING'");
  });

  it('takes an untyped value as it is', () => {
    expect(rest({ value: { a: 1 } })[0]?.['out']?.value).toEqual({ a: 1 });
  });

  it('reads a Short as a whole number, and any known type without a value as null', () => {
    expect(rest({ type: 'Short', value: 3 })[0]?.['out']?.value).toBe(3);
    expect(rest({ type: 'Integer', value: null })[0]?.['out']?.value).toBeNull();
    expect(rest({ type: 'Null', value: 'x' })[0]?.['out']?.value).toBeNull();
    expect(rest({ value: null })[0]?.['out']?.value).toBeNull();
  });

  it('answers 404 for a decision the model does not have', () => {
    expect(() => evaluateRest(dmn, 'nope')).toThrow(
      expect.objectContaining({ status: 404, name: 'RestError' })
    );
  });

  it.each([
    [{ type: 'Json', value: { a: 1 } }, 'a JSON text'],
    [{ type: 'Json', value: '{' }, 'a valid JSON text'],
    [{ type: 'Integer', value: 1.5 }, 'a whole number'],
    [{ type: 'Boolean', value: 'true' }, 'a boolean'],
    [{ type: 'Unknown', value: 1 }, 'Unsupported value type'],
    [{ type: 'Unknown', value: null }, 'Unsupported value type'],
    [{ type: 'String', value: 1 }, 'a string'],
    [{ type: 'Date', value: 1 }, 'a date as'],
    [{ type: 'Double', value: '1' }, 'a number'],
    [{ type: 'Long', value: Infinity }, 'a number'],
  ])('answers 400 for %j', (variable, message) => {
    expect(() => rest(variable)).toThrow(RestError);
    expect(() => rest(variable)).toThrow(message);
  });

  it('refuses the value types it cannot read yet', () => {
    expect(() => rest({ type: 'Bytes', value: 'AQI=' })).toThrow(UnsupportedError);
  });

  it('reads a Date as the local date-time at the zone the engine runs in', () => {
    expect(rest({ type: 'Date', value: '2026-01-01T00:30:00.000+0100' })).toEqual([
      { out: { type: null, value: '2025-12-31T23:30:00', valueInfo: null } },
    ]);
    expect(() => rest({ type: 'Date', value: '2026-01-01' })).toThrow(RestError);
  });

  it('answers 500 when the decision fails', () => {
    const failing = parseDmn(
      '<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="m">' +
        '<decision id="f"><variable name="f"/><literalExpression><text>{}.g(1)</text></literalExpression></decision>' +
        '</definitions>'
    );
    expect(() => evaluateRest(failing, 'f')).toThrow(
      expect.objectContaining({ status: 500, type: 'RestException' })
    );
  });
});

describe('fromJsonText', () => {
  it('keeps whole numbers exact, as Jackson does', () => {
    expect(String(fromJsonText('12345678901234567891'))).toBe('12345678901234567891');
  });

  it('reads other numbers as doubles', () => {
    expect(String(fromJsonText('0.1'))).toBe('0.1');
    // Jackson reads 1e2 as the double 100.0, which keeps its scale in FEEL.
    expect(String(fromJsonText('1e2'))).toBe('100.0');
  });
});

describe('javaDoubleString', () => {
  it.each([
    [0.25, '0.25'],
    [1, '1.0'],
    [1e7, '1.0E7'],
    [12345678.5, '1.23456785E7'],
    [0.001, '0.001'],
    [0.0001, '1.0E-4'],
    [-1.5e-10, '-1.5E-10'],
    [0, '0.0'],
    [-0, '-0.0'],
    [NaN, 'NaN'],
    [-Infinity, '-Infinity'],
  ])('prints %d as %s', (d, text) => {
    expect(javaDoubleString(d)).toBe(text);
  });
});
