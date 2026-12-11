// The FEEL API. What expressions give is tested against Operaton's recorded answers
// (test/feel-snippets.test.ts, test/pa-model.test.ts); this covers what those cannot.
import { describe, expect, it } from 'vitest';

import { FeelSyntaxError, parseExpression, parseUnaryTests, toJs } from './index.ts';

describe('parseExpression', () => {
  it('refuses an expression that is not FEEL', () => {
    expect(() => parseExpression('1 +')).toThrow(FeelSyntaxError);
    expect(() => parseExpression('{a: }')).toThrow(FeelSyntaxError);
  });

  it('refuses what feel-scala does not read as FEEL, though lezer-feel does', () => {
    for (const source of [
      '1 < 2 = true',
      '1 in [1..5] = true',
      '< 5 = true',
      '1 + if true then 1 else 2',
      '(function(x) x)(1)',
      '{f: function(x) x}.f(1)',
      '[1] instance of list<number>',
      'x instance of date time',
      'Years of Service',
      '{a b: 1}.a b',
      'for a b in [1] return 1',
      'for null in [1] return 1',
    ]) {
      expect(() => parseExpression(source), source).toThrow(FeelSyntaxError);
    }
    expect(parseExpression('(1 < 2) = true').evaluate()).toMatchObject({ value: true });
    // Names with spaces where feel-scala reads them: escaped, keys, functions, `time offset`.
    for (const source of [
      '`a b`',
      '{a b: 1}',
      'string join(["a"])',
      'x.time offset',
      '1 instance of date and time',
    ]) {
      expect(() => parseExpression(source), source).not.toThrow();
    }
    expect(parseExpression('a.b.f(1)').evaluate({ a: { b: {} } }).ok).toBe(false);
  });

  it('can be evaluated many times, with other variables', () => {
    const expression = parseExpression('x * 2');
    const twice = (x: number) => {
      const evaluation = expression.evaluate({ x });
      return evaluation.ok ? toJs(evaluation.value) : evaluation.error;
    };
    expect(twice(2)).toBe(4);
    expect(twice(3.5)).toBe(7);
  });

  it('takes the variables as a Map too', () => {
    const evaluation = parseExpression('`a b` + 1').evaluate(new Map([['a b', 1]]));
    expect(evaluation.ok && toJs(evaluation.value)).toBe(2);
  });
});

describe('evaluate', () => {
  it('reports what it records without failing, as feel-scala does', () => {
    const evaluation = parseExpression('missing + 1').evaluate();
    expect(evaluation).toMatchObject({ ok: true, value: null });
    expect(evaluation.failures).toContainEqual({
      type: 'NO_VARIABLE_FOUND',
      message: "No variable found with name 'missing'",
    });
  });

  it('fails when the expression as a whole fails, as Operaton fails the evaluation', () => {
    const evaluation = parseExpression('a.f(1)').evaluate({ a: { b: 1 } });
    expect(evaluation.ok).toBe(false);
  });

  it('lets a function of the expression shadow a built-in', () => {
    const evaluation = parseExpression('{today: function(s) s, r: today("a")}.r').evaluate();
    expect(evaluation.ok && evaluation.value).toBe('a');
  });

  it('computes with decimals, not doubles', () => {
    const evaluation = parseExpression('0.1 * 3 = 0.3').evaluate();
    expect(evaluation.ok && evaluation.value).toBe(true);
  });
});

describe('parseUnaryTests', () => {
  const test = (source: string, input: unknown, variables = {}) => {
    const evaluation = parseUnaryTests(source).evaluate(input, variables);
    return evaluation.ok ? toJs(evaluation.value) : `fails: ${evaluation.error}`;
  };

  it('tests the input against comparisons, intervals and values', () => {
    expect(test('< 5', 3)).toBe(true);
    expect(test('[1..5)', 5)).toBe(false);
    expect(test('"a", "b"', 'b')).toBe(true);
    expect(test('"a", "b"', 'c')).toBe(false);
    expect(test('-', null)).toBe(true);
    expect(test('not(1, 2)', 3)).toBe(true);
    expect(test('not(1, 2)', 2)).toBe(false);
  });

  it('reads the input as cellInput, and as ? in an expression', () => {
    expect(test('cellInput > 3', 4)).toBe(true);
    expect(test('? > 3', 4)).toBe(true);
    expect(test('count(?) = 2', [1, 2])).toBe(true);
    expect(test('x + 1', 3, { x: 2 })).toBe(true);
    expect(test('[1, 2]', 2)).toBe(true);
  });

  it('answers null when a test cannot decide', () => {
    expect(test('< 5', 'a')).toBe(null);
    expect(test('[1..5]', null)).toBe(null);
    expect(test('not("a")', 1)).toBe(null);
  });

  it('reads true on its own at the end as equality, and elsewhere as a test that is met', () => {
    expect(test('true', false)).toBe(false);
    expect(test('true, false', false)).toBe(true);
  });

  it('refuses text that is not unary tests', () => {
    expect(() => parseUnaryTests('< ')).toThrow(FeelSyntaxError);
    expect(() => parseUnaryTests('[1..')).toThrow(FeelSyntaxError);
  });
});
