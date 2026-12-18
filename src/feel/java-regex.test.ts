// The translated regular expressions give what java.util.regex gives. The answers are Java's own,
// recorded in test/fixtures/java/regex.json by test/oracle/java-regex.ts.
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import type { RegexCase } from '../../test/oracle/java-regex.ts';
import { UnsupportedError } from './errors.ts';
import { compileJavaRegex, InvalidPatternError, javaReplace, javaSplit } from './java-regex.ts';

const cases = JSON.parse(readFileSync('test/fixtures/java/regex.json', 'utf8')) as RegexCase[];

describe('as Java answers', () => {
  it.each(
    cases.map((c) => ({
      ...c,
      name: `/${c.pattern}/${c.flags ?? ''} on ${JSON.stringify(c.input)}`,
    }))
  )('$name', ({ pattern, flags, input, replacement = '', unsupported, java }) => {
    if (java === undefined) throw new Error('not recorded');
    if (unsupported) {
      expect(java, 'Java refuses it too: not a case of ours').not.toBeNull();
      expect(() => compileJavaRegex(pattern, flags)).toThrow(UnsupportedError);
      return;
    }
    if (java === null) {
      expect(() => compileJavaRegex(pattern, flags)).toThrow(InvalidPatternError);
      return;
    }
    const regex = compileJavaRegex(pattern, flags);
    expect([...input.matchAll(regex)].map(([match]) => match)).toEqual(java.matches);
    expect(javaSplit(input, regex)).toEqual(java.split);
    if (java.replaced === null) {
      expect(() => javaReplace(input, regex, replacement)).toThrow(InvalidPatternError);
    } else {
      expect(javaReplace(input, regex, replacement)).toBe(java.replaced);
    }
  });
});
