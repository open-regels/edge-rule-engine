// Decision tables where no recording goes: a COLLECT table's aggregation per Java number type, and
// models a decision table may not have.
import { describe, expect, it } from 'vitest';

import { UnsupportedError } from '../feel/errors.ts';
import { DmnModelError, parseDmn } from './model.ts';

/** A table whose rules all match, each giving one of `outputs`. */
function table(aggregation: string, typeRef: string | undefined, outputs: string[]): string {
  const rules = outputs.map(
    (text, i) =>
      `<rule id="r${i}"><inputEntry id="i${i}"><text>-</text></inputEntry>` +
      `<outputEntry id="o${i}"><text>${text}</text></outputEntry></rule>`
  );
  return (
    '<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="m"><decision id="d">' +
    `<variable name="d"/><decisionTable id="t" hitPolicy="COLLECT" aggregation="${aggregation}">` +
    '<input id="in"><inputExpression id="ie"><text>1</text></inputExpression></input>' +
    `<output id="out" name="out"${typeRef ? ` typeRef="${typeRef}"` : ''}/>${rules.join('')}` +
    '</decisionTable></decision></definitions>'
  );
}

const aggregate = (aggregation: string, typeRef: string | undefined, outputs: string[]) =>
  parseDmn(table(aggregation, typeRef, outputs)).evaluateDecision('d').resultList[0]?.['out'];

describe('COLLECT', () => {
  it.each([
    ['MIN', 'integer', ['3', '1', '2'], 1],
    ['MAX', 'integer', ['1', '3', '2'], 3],
    ['SUM', 'integer', ['1', '3', '2'], 6],
    // An int overflows, as Java's does.
    ['SUM', 'integer', ['2147483647', '1'], -2147483648],
    ['MIN', 'long', ['3000000000', '1', '2'], 1],
    ['MAX', 'long', ['1', '3000000000', '2'], 3000000000],
    ['SUM', 'long', ['3000000000', '1'], 3000000001],
    ['MIN', 'double', ['2.5', '1.5', '2.5'], 1.5],
    ['MAX', 'double', ['1.5', '2.5', '1.5'], 2.5],
    ['MAX', 'double', ['1.5', '1.5'], 1.5],
    ['SUM', undefined, ['1', '2'], 3],
    ['MIN', undefined, ['2', '1.5'], 1.5],
    ['MAX', undefined, ['"2"', '"10"'], 10],
    // Too large for a long: Operaton falls back to a double.
    ['MAX', undefined, ['"9223372036854775808"', '1'], 2 ** 63],
    ['COUNT', undefined, ['"a"', '"b"'], 2],
  ])('%s of %s %j', (aggregation, typeRef, outputs, value) => {
    expect(aggregate(aggregation, typeRef, outputs)).toBe(value);
  });

  it('takes -0.0 to be less than 0.0, as Double.compare does', () => {
    expect(aggregate('MIN', undefined, ['"0.0"', '"-0.0"', '0.5'])).toBe(0);
    expect(aggregate('MAX', undefined, ['"-0.0"', '"0.0"', '-0.5'])).toBe(0);
  });

  it('refuses a result that is no number', () => {
    expect(() => aggregate('SUM', undefined, ['"NaN"', '1.5'])).toThrow(UnsupportedError);
    expect(() => aggregate('MAX', undefined, ['1.5', '"NaN"', '"NaN"', '2'])).toThrow(
      UnsupportedError
    );
    expect(() => aggregate('MAX', undefined, ['"a"', '1'])).toThrow('aggregatable type');
  });
});

describe('a decision table', () => {
  it.each(['input id="in"', 'output id="out"', 'rule id="r0"'])(
    'is refused without <%s>’s id',
    (element) => {
      const xml = table('SUM', undefined, ['1']);
      const without = xml.replace(`<${element}`, `<${element.split(' ')[0] ?? ''}`);
      expect(without).not.toBe(xml);
      expect(() => parseDmn(without)).toThrow(DmnModelError);
      expect(() => parseDmn(without)).toThrow('has no id');
    }
  );
});
