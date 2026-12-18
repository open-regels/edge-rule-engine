import { describe, expect, it, vi } from 'vitest';

import { Dec } from './decimal.ts';
import { fromJson, toJson } from './json.ts';
import { FeelRange } from './range.ts';
import { FeelFunction } from './values.ts';

describe('fromJson', () => {
  it('reads a whole number exactly, any other as a double', () => {
    const read = (text: string) => String(fromJson(text) as Dec);
    expect(read('12345678901234567890')).toBe('12345678901234567890');
    expect(read('1.50')).toBe('1.5');
    expect(read('1e2')).toBe('100.0');
    expect(fromJson('1e999')).toBeNull();
  });

  it('reads what it can where the platform gives no source text', () => {
    const parse = JSON.parse;
    const spy = vi.spyOn(JSON, 'parse').mockImplementation((text, reviver) =>
      parse(text, function (this: unknown, key, value: unknown) {
        return reviver ? (reviver.call(this, key, value) as unknown) : value;
      })
    );
    try {
      expect(String(fromJson('12'))).toBe('12');
      expect(String(fromJson('1.5'))).toBe('1.5');
      expect(fromJson('1e999')).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });

  it('gives undefined for a text that is not JSON', () => {
    expect(fromJson('{')).toBeUndefined();
  });
});

describe('toJson', () => {
  it('escapes a text as Jackson does', () => {
    const text = '"\\\n\r\t\b\f\u0001\u001f/é😀';
    const json = toJson(text);
    expect(json).toBe('"\\"\\\\\\n\\r\\t\\b\\f\\u0001\\u001F/é😀"');
    expect(JSON.parse(json)).toBe(text);
  });

  it('writes a range and a function as a text', () => {
    const range = new FeelRange(
      { value: new Dec(1), closed: true },
      { value: new Dec(5), closed: false }
    );
    expect(toJson(range)).toBe('"[1..5)"');
    expect(toJson(new FeelFunction(['a', 'b'], () => null))).toBe('"function(a, b)"');
  });
});
