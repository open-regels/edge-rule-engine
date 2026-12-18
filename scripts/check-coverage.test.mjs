import assert from 'node:assert/strict';
import { test } from 'node:test';

import { check } from './check-coverage.mjs';

const file = (pct) => ({ branches: { pct } });

test('passes at the floor', () => assert.deepEqual(check({ 'a.ts': file(90) }, {}), []));

test('fails below it', () => assert.match(check({ 'a.ts': file(89.9) }, {})[0], /a\.ts.*89\.9/));

test('rounds down, never up to the floor', () =>
  assert.match(check({ 'a.ts': file(89.99) }, {})[0], /89\.9%/));

test('holds a listed file to its figure', () => {
  assert.deepEqual(check({ 'a.ts': file(70) }, { 'a.ts': 70 }), []);
  assert.match(check({ 'a.ts': file(69.9) }, { 'a.ts': 70 })[0], /ratchet/);
});

test('a listed file at the floor must leave the list', () =>
  assert.match(check({ 'a.ts': file(95) }, { 'a.ts': 70 })[0], /remove/));

test('a listed file that is not measured fails', () =>
  assert.match(check({}, { 'a.ts': 70 })[0], /not measured/));

test('a file of which no line runs fails, though without branches it counts as 100%', () => {
  const lines = (total, covered) => ({ 'a.ts': { ...file(100), lines: { total, covered } } });
  assert.match(check(lines(3, 0), {})[0], /a\.ts.*no test runs/);
  assert.deepEqual(check(lines(3, 1), {}), []);
  assert.deepEqual(check(lines(0, 0), {}), [], 'types only');
});

test('ignores the total', () => assert.deepEqual(check({ total: file(10) }, {}), []));
