import { describe, expect, it } from 'vitest';

import { parseExactJson, significantDigits, sortKeys, toRestVariables } from './fixture.ts';

describe('toRestVariables', () => {
  it('sends a Json value as JSON text and any other value as it is', () => {
    expect(
      toRestVariables({
        bronnen: { type: 'Json', value: [{ bruto: 20000.5 }] },
        peildatum: { type: 'String', value: '2026-08-31' },
        leeg: { type: 'Null', value: null },
      })
    ).toEqual({
      bronnen: { type: 'Json', value: '[{"bruto":20000.5}]' },
      peildatum: { type: 'String', value: '2026-08-31' },
      leeg: { type: 'Null', value: null },
    });
  });
});

describe('sortKeys', () => {
  it('sorts the keys of every object and keeps the order of lists', () => {
    const sorted = sortKeys({ b: [{ z: 1, a: 2 }, 3], a: null });
    expect(JSON.stringify(sorted)).toBe('{"a":null,"b":[{"a":2,"z":1},3]}');
  });
});

describe('significantDigits', () => {
  it.each([
    ['0', 1],
    ['100', 1],
    ['-2667.5', 5],
    ['0.0012300', 5],
    ['1.5E10', 2],
    ['12345678901234567', 17],
  ])('%s has %d', (source, digits) => {
    expect(significantDigits(source)).toBe(digits);
  });
});

describe('parseExactJson', () => {
  it('parses what a double can hold', () => {
    expect(parseExactJson('{"a":[2667.5,1.0E7,4]}')).toEqual({ a: [2667.5, 1e7, 4] });
  });

  it('refuses a number with more digits than a JavaScript number holds', () => {
    expect(() => parseExactJson('{"saldo":0.333333333333333333333333}')).toThrow(
      /24 significant digits/
    );
  });
});
