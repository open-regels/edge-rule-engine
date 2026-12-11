import { describe, expect, it } from 'vitest';

import { firstDifference } from './record.ts';

describe('firstDifference', () => {
  it('is null for equal values', () => {
    expect(firstDifference({ a: [1, { b: null }] }, { a: [1, { b: null }] })).toBeNull();
  });

  it('names the path of the first difference', () => {
    expect(firstDifference({ a: [1, { b: 2 }] }, { a: [1, { b: 3 }] })).toBe('.a[1].b');
  });

  it('names a key only one side has', () => {
    expect(firstDifference({ a: 1 }, { a: 1, c: 2 })).toBe('.c');
  });

  it('names the root when there is nothing recorded yet', () => {
    expect(firstDifference(undefined, { a: 1 })).toBe('(root)');
  });
});
