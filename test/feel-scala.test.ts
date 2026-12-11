// feel-scala's own tests, ported by scripts/port-feel-scala-tests.mjs (test/feel-scala/README.md):
// each evaluates an expression, or unary tests against an input, and expects a result, null, or
// a failure. A case this engine answers differently on purpose is in KNOWN_DIFFERENCES, which is
// checked too, so a difference that goes away is noticed.
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  Dec,
  type Evaluation,
  FeelContext,
  FeelRange,
  FeelSyntaxError,
  FeelTime,
  parseExpression,
  parseUnaryTests,
  type Val,
} from '../src/feel/index.ts';
import { sameValue } from '../src/feel/values.ts';
import { KNOWN_DIFFERENCES } from './feel-scala/known-differences.ts';

/** A value as the port writes it (see the script). */
type Tagged =
  | null
  | string
  | boolean
  | Tagged[]
  | { n: string }
  | { t: string; v: string }
  | { ctx: [string, Tagged][] }
  | { range: [boolean, Tagged, boolean, Tagged] };

interface Case {
  id: string;
  test: string;
  expression?: string;
  unaryTests?: string;
  input?: Tagged;
  variables?: [string, Tagged][];
  result?: Tagged;
  fails?: true | 'parse';
  /** Evaluated through FeelEngine, whose result is a Java value. */
  engine?: true;
}

const { cases } = JSON.parse(
  readFileSync(new URL('feel-scala/cases.json', import.meta.url), 'utf8')
) as { cases: Case[] };

/** A tagged value as a FEEL value; a temporal one is read by its FEEL constructor. */
function decode(value: Tagged): Val {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(decode);
  if ('n' in value) return new Dec(value.n);
  if ('ctx' in value) return new FeelContext(new Map(value.ctx.map(([k, v]) => [k, decode(v)])));
  if ('range' in value) {
    const [startClosed, start, endClosed, end] = value.range;
    return new FeelRange(
      { value: decode(start), closed: startClosed },
      { value: decode(end), closed: endClosed }
    );
  }
  const evaluation = parseExpression(`${value.t}(${JSON.stringify(value.v)})`).evaluate();
  if (!evaluation.ok || evaluation.value === null) {
    throw new Error(`the port cannot read ${value.t} "${value.v}"`);
  }
  return evaluation.value;
}

function run(testCase: Case): Evaluation {
  const variables = new Map((testCase.variables ?? []).map(([k, v]) => [k, decode(v)]));
  try {
    return testCase.unaryTests === undefined
      ? parseExpression(testCase.expression ?? '').evaluate(variables)
      : parseUnaryTests(testCase.unaryTests).evaluate(decode(testCase.input ?? null), variables);
  } catch (error) {
    if (!(error instanceof FeelSyntaxError)) throw error;
    return { ok: false, error: `failed to parse: ${error.message}`, failures: [] };
  }
}

/** The result as FeelEngine hands it to Java: a time loses its zone (ZonedTime.toOffsetTime). */
function unpacked(value: Val): Val {
  if (value instanceof FeelTime && value.zone) return new FeelTime(value.local, value.offset);
  if (Array.isArray(value)) return value.map(unpacked);
  if (value instanceof FeelContext) {
    return new FeelContext(new Map([...value.entries].map(([k, v]) => [k, unpacked(v)])));
  }
  return value;
}

/** Whether the evaluation is the outcome the case expects. */
function matches(testCase: Case, evaluation: Evaluation): boolean {
  if (testCase.fails === 'parse')
    return !evaluation.ok && evaluation.error.startsWith('failed to parse');
  if (testCase.fails) return !evaluation.ok;
  if (!evaluation.ok) return false;
  const value = testCase.engine ? unpacked(evaluation.value) : evaluation.value;
  return sameValue(value, decode(testCase.result ?? null));
}

describe('feel-scala 1.21.1, its own tests', () => {
  it.each(cases)('$id: $test', (testCase) => {
    const evaluation = run(testCase);
    const known = KNOWN_DIFFERENCES.get(testCase.id);
    if (known) {
      expect(matches(testCase, evaluation), `known difference: ${known}`).toBe(false);
      return;
    }
    const answer = evaluation.ok ? evaluation.value : `fails: ${evaluation.error}`;
    expect(
      matches(testCase, evaluation),
      `${testCase.expression ?? testCase.unaryTests} gave ${String(answer)}`
    ).toBe(true);
  });

  it('lists only differences of cases that exist', () => {
    const ids = new Set(cases.map((c) => c.id));
    expect([...KNOWN_DIFFERENCES.keys()].filter((id) => !ids.has(id))).toEqual([]);
  });
});
