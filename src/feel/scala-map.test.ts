import { expect, it } from 'vitest';

import { javaStringHash, scalaMapOrder } from './scala-map.ts';

it('hashes a text as java.lang.String does', () => {
  // "Aa" and "BB" are Java's well-known collision.
  expect(javaStringHash('Aa')).toBe(2112);
  expect(javaStringHash('BB')).toBe(2112);
  expect(javaStringHash('')).toBe(0);
});

it('keeps keys with the same hash together, in their order', () => {
  const order = scalaMapOrder(['BB', 'x', 'Aa', 'y', 'z']);
  expect([...order].sort()).toEqual(['Aa', 'BB', 'x', 'y', 'z']);
  expect(order.indexOf('Aa')).toBe(order.indexOf('BB') + 1);
});
