// The FEEL API. What expressions give is tested against Operaton's recorded answers
// (test/feel-snippets.test.ts, test/pa-model.test.ts); this covers what those cannot.
import { describe, expect, it } from 'vitest';

import {
  FeelSyntaxError,
  NotImplementedError,
  parseExpression,
  toJs,
  UnsupportedError,
} from './index.ts';

describe('parseExpression', () => {
  it('refuses an expression that is not FEEL', () => {
    expect(() => parseExpression('1 +')).toThrow(FeelSyntaxError);
    expect(() => parseExpression('{a: }')).toThrow(FeelSyntaxError);
  });

  it('refuses FEEL this engine does not support yet, at parse time', () => {
    expect(() => parseExpression('x instance of number')).toThrow(UnsupportedError);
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
    const evaluation = parseExpression('a b + 1').evaluate(new Map([['a b', 1]]));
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
    const evaluation = parseExpression('{a: 1}.f(1)').evaluate();
    expect(evaluation.ok).toBe(false);
  });

  it('never answers null for a built-in it does not have yet', () => {
    expect(() => parseExpression('string length("abc")').evaluate()).toThrow(NotImplementedError);
  });

  it('lets a function of the expression shadow a built-in it does not have yet', () => {
    const evaluation = parseExpression('{trim: function(s) s, r: trim("a")}.r').evaluate();
    expect(evaluation.ok && evaluation.value).toBe('a');
  });

  it('computes with decimals, not doubles', () => {
    const evaluation = parseExpression('0.1 * 3 = 0.3').evaluate();
    expect(evaluation.ok && evaluation.value).toBe(true);
  });
});
