// What the built-ins do with arguments that do not fit, and a few answers no recording holds. The
// rest is tested against Operaton's recorded answers (test/feel-snippets.test.ts).
import { afterEach, describe, expect, it, vi } from 'vitest';

import { parseExpression, toJs } from './index.ts';

const evaluate = (source: string, variables: Record<string, unknown> = {}) => {
  const evaluation = parseExpression(source).evaluate(variables);
  if (!evaluation.ok) throw new Error(evaluation.error);
  return { value: toJs(evaluation.value), failures: evaluation.failures };
};
const valueOf = (source: string, variables?: Record<string, unknown>) =>
  evaluate(source, variables).value;

describe('arguments of another type', () => {
  it.each([
    // numbers
    'floor("1")',
    'floor("1", 1)',
    'ceiling("1")',
    'decimal("1", 2)',
    'decimal(1, "2")',
    'decimal(1, 2, 3)',
    'abs("1")',
    'modulo("1", 2)',
    'modulo(1, "2")',
    'sqrt("4")',
    'log("1")',
    'exp("1")',
    'odd("1")',
    'even("1")',
    'round up("1", 0)',
    // strings
    'substring(1, 1)',
    'substring("a", "1")',
    'substring("a", 1, "1")',
    'string length(1)',
    'upper case(1)',
    'lower case(1)',
    'substring before(1, "a")',
    'substring before("a", 1)',
    'substring after(1, "a")',
    'replace(1, "a", "b")',
    'replace("a", "a", "b", 1)',
    'contains("a", 1)',
    'starts with("a", 1)',
    'ends with("a", 1)',
    'matches("a", 1)',
    'matches("a", "a", 1)',
    'split("a", 1)',
    'extract("a", 1)',
    'trim(1)',
    'to base64(1)',
    'is blank(1)',
    // lists
    'count(1)',
    'sublist(1, 1)',
    'sublist([1], "1")',
    'sublist([1], 1, "1")',
    'insert before(1, 1, 1)',
    'remove([1], "1")',
    'reverse(1)',
    'index of(1, 1)',
    'distinct values(1)',
    'duplicate values(1)',
    'flatten(1)',
    'sort(1, function(x, y) x < y)',
    'sort([1], 1)',
    'string join(1)',
    'string join(1, ",")',
    'string join(["a"], 1)',
    'string join(1, ",", "<", ">")',
    'string join(["a"], ",", "<", 1)',
    'is empty(1)',
    'partition([1], "1")',
    // contexts, conversions and ranges
    'get entries(1)',
    'context put(1, "a", 1)',
    'context put({}, 1, 1)',
    'number(1)',
    'number(1, ",")',
    'number(1, ",", ".")',
    'number("1", 1, ".")',
    'from json(1)',
  ])('%s gives null and reports the call', (source) => {
    const { value, failures } = evaluate(source);
    expect(value).toBeNull();
    expect(failures).toContainEqual(
      expect.objectContaining({ type: 'FUNCTION_INVOCATION_FAILURE' })
    );
  });
});

describe('arguments that fail the evaluation', () => {
  // feel-scala matches these on ranges and points only: a scala.MatchError, caught nowhere.
  it.each([
    'overlaps(1, 2)',
    'overlaps before(1, 2)',
    'overlaps after(1, 2)',
    'includes(1, 2)',
    'during(1, 2)',
    'starts(1, 2)',
    'finishes(1, 2)',
  ])('%s', (source) => {
    const evaluation = parseExpression(source).evaluate();
    expect(evaluation).toMatchObject({ ok: false });
    expect(!evaluation.ok && evaluation.error).toContain('MatchError');
  });

  it.each([
    ['assert(1, false)', 'The condition is not fulfilled'],
    ['assert(1, false, "why")', 'why'],
    ['assert(1, false, 1)', 'Illegal arguments'],
  ])('%s: %s', (source, message) => {
    const evaluation = parseExpression(source).evaluate();
    expect(!evaluation.ok && evaluation.error).toContain(message);
  });
});

describe('string join', () => {
  it.each([
    ['string join(["a", null, "b"])', 'ab'],
    ['string join(["a", "b"], null)', 'ab'],
    ['string join(["a", "b"], ",", "<", ">")', '<a,b>'],
    ['string join(["a", "b"], null, "<", ">")', '<ab>'],
    ['string join(["a", "b"], ",", null, null)', 'a,b'],
    ['string join(["a", "b"], null, null, null)', 'ab'],
    ['string join(["a", 1])', null],
  ])('%s gives %j', (source, value) => {
    expect(valueOf(source)).toBe(value);
  });
});

describe('to base64', () => {
  // The expected texts are Node's own encoding of the UTF-8 bytes.
  it.each(['', 'a', 'ab', 'abc', 'é', '€', '😀', 'a~ÿ?>'])('encodes %j', (text) => {
    expect(valueOf('to base64(x)', { x: text })).toBe(Buffer.from(text, 'utf8').toString('base64'));
  });

  it('replaces half a surrogate pair by a question mark, as Java does', () => {
    expect(valueOf('to base64(x)', { x: 'a\ud83d' })).toBe(Buffer.from('a?').toString('base64'));
  });
});

describe('three-valued all and any', () => {
  it.each([
    ['all([true, null])', null],
    ['all([null, false])', false],
    ['all([null, true])', null],
    ['any([false, null])', null],
    ['any([null, true])', true],
    ['any([null, false])', null],
  ])('%s is %j', (source, value) => {
    expect(valueOf(source)).toBe(value);
  });
});

describe('number', () => {
  it.each([
    ['number("1.000,5", ".", ",")', 1000.5],
    ['number("1,5", null, ",")', 1.5],
    ['number("1 000", " ", null)', 1000],
    ['number("1,000", ",", ",")', null],
    ['number("1;000", ";")', null],
  ])('%s gives %j', (source, value) => {
    expect(valueOf(source)).toBe(value);
  });
});

describe('sort', () => {
  it('keeps equal items in their order', () => {
    expect(
      valueOf('sort([{k: 2, v: "a"}, {k: 1, v: "b"}, {k: 2, v: "c"}], function(x, y) x.k < y.k).v')
    ).toEqual(['b', 'a', 'c']);
  });

  it('gives null when the function does not give a boolean', () => {
    const { value, failures } = evaluate('sort([2, 1], function(x, y) 1)');
    expect(value).toBeNull();
    expect(failures[0]?.message).toContain('expected boolean');
  });
});

describe('durations and patterns', () => {
  it.each([
    ['abs(duration("-PT5H")) = duration("PT5H")', true],
    ['abs(duration("PT5H")) = duration("PT5H")', true],
    ['abs(duration("-P1Y")) = duration("P1Y")', true],
    ['matches("a", "[")', null],
    ['replace("a", "a", "$1")', null],
    ['split("a", "[")', null],
  ])('%s gives %j', (source, value) => {
    expect(valueOf(source)).toBe(value);
  });
});

describe('uuid', () => {
  afterEach(() => vi.unstubAllGlobals());
  const VERSION_7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

  it('gives a version 7 UUID', () => {
    expect(valueOf('uuid()')).toMatch(VERSION_7);
    expect(valueOf('uuid() = uuid()')).toBe(false);
  });

  it('does so where the platform has no crypto', () => {
    vi.stubGlobal('crypto', undefined);
    expect(valueOf('uuid()')).toMatch(VERSION_7);
  });
});
