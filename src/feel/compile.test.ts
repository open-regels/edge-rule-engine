// Expressions on values that do not fit, where no recording goes: what they give, and the failure
// they report. What expressions give is tested against Operaton's recorded answers
// (test/feel-snippets.test.ts).
import { describe, expect, it } from 'vitest';

import { UnsupportedError } from './errors.ts';
import { parseExpression, toJs } from './index.ts';

describe('values of another type', () => {
  it.each([
    ['"a" ** 2', 'INVALID_TYPE'],
    ['2 ** "a"', 'INVALID_TYPE'],
    ['-"a"', 'INVALID_TYPE'],
    ['duration("P1M") + duration("PT1H")', 'INVALID_TYPE'],
    ['duration("PT1H") + duration("P1M")', 'INVALID_TYPE'],
    ['time("10:00:00") + duration("P1M")', 'INVALID_TYPE'],
    ['time("10:00:00") - duration("P1M")', 'INVALID_TYPE'],
    ['1 - duration("PT1H")', 'INVALID_TYPE'],
    ['1 + duration("PT1H")', 'INVALID_TYPE'],
    ['duration("PT1H") * "a"', 'INVALID_TYPE'],
    ['duration("PT1H") / 0', 'INVALID_TYPE'],
    ['null[1]', 'INVALID_TYPE'],
    ['for x in 1 return x', 'INVALID_TYPE'],
    ['for x in 1.."b" return x', 'INVALID_TYPE'],
    ['some x in [1] satisfies "a"', 'INVALID_TYPE'],
    ['1 between null and 3', 'NOT_COMPARABLE'],
    ['5 in (> "a")', 'NOT_COMPARABLE'],
    ['nothing(1)', 'NO_FUNCTION_FOUND'],
    ['nothing(a: 1)', 'NO_FUNCTION_FOUND'],
    ['count(no such name: [1])', 'NO_FUNCTION_FOUND'],
  ])('%s gives null and reports %s', (source, type) => {
    const evaluation = parseExpression(source).evaluate();
    expect(evaluation).toMatchObject({ ok: true, value: null });
    expect(evaluation.failures).toContainEqual(expect.objectContaining({ type }));
  });
});

describe('durations', () => {
  it.each([
    ['duration("PT1H") + time("10:00:00")', '11:00:00'],
    ['time("10:00:00") + duration("PT15H")', '01:00:00'],
    ['duration("P1M") + date("2026-01-31")', '2026-02-28'],
    ['date and time("2026-01-31T00:00:00") + duration("P1M")', '2026-02-28T00:00:00'],
    ['date("2026-01-01") + duration("PT25H")', '2026-01-02'],
    ['2 * duration("P1M") = duration("P2M")', true],
    ['date and time("2026-01-01")', '2026-01-01T00:00:00'],
  ])('%s gives %j', (source, value) => {
    const evaluation = parseExpression(source).evaluate();
    expect(evaluation.ok && toJs(evaluation.value)).toBe(value);
  });

  it('divides by zero, as Java does, when the divisor is under a millisecond', () => {
    const evaluation = parseExpression('duration("PT1H") / duration("PT0.0001S")').evaluate();
    expect(!evaluation.ok && evaluation.error).toContain('/ by zero');
  });
});

describe('a failed assertion', () => {
  // feel-scala passes a fatal error on through every expression around it.
  it.each([
    'A + 1',
    '-A',
    '[A]',
    '{a: A}',
    'A.a',
    'A[1]',
    '[1][A]',
    'A[item > 1]',
    'if A then 1 else 2',
    'for x in A return x',
    'for x in [1] return A',
    'some x in [1] satisfies A',
    'A instance of number',
    'A in [1]',
    '1 in A',
    'A between 1 and 2',
    'A = 1',
    'A != 1',
    'A and true',
    'not(A)',
    'count(A)',
  ])('fails %s', (source) => {
    const evaluation = parseExpression(source.replace('A', 'assert(1, false)')).evaluate();
    expect(evaluation.ok).toBe(false);
    expect(!evaluation.ok && evaluation.error).toContain('The condition is not fulfilled');
  });
});

it('refuses an external function, instead of giving its mapping as the result', () => {
  expect(() =>
    parseExpression('function(x) external {java: {class: "java.lang.Math"}}').evaluate()
  ).toThrow(UnsupportedError);
});
