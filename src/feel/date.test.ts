import { describe, expect, it } from 'vitest';

import { FeelDate } from './date.ts';

describe('FeelDate', () => {
  it.each([
    ['2024-02-29', true],
    ['2026-02-29', false],
    ['2000-02-29', true],
    ['1900-02-29', false],
    ['2026-04-31', false],
    ['2026-13-01', false],
    ['2026-1-01', false],
    ['20260101', false],
    ['-0001-12-31', true],
    ['+2026-01-01', false],
  ])('parses %s: %s', (text, valid) => {
    expect(FeelDate.parse(text) !== null).toBe(valid);
  });

  it.each([
    ['1970-01-01', 4],
    ['2026-08-31', 1],
    ['2026-12-13', 7],
    ['1600-03-01', 3],
    ['-0001-12-31', 5],
  ])('knows the ISO weekday of %s: %d', (text, weekday) => {
    expect(FeelDate.parse(text)?.weekday).toBe(weekday);
  });

  it.each([
    [2026, 1, 1, '2026-01-01'],
    [33, 5, 6, '0033-05-06'],
    [12026, 1, 1, '+12026-01-01'],
    [-1, 12, 31, '-0001-12-31'],
  ])('prints %d-%d-%d as Java does: %s', (y, m, d, text) => {
    expect(FeelDate.of(y, m, d)?.toString()).toBe(text);
  });
});
