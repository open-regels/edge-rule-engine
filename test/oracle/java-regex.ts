// Records what Java's regular expressions answer (test/fixtures/java/regex.json), which
// src/feel/java-regex.test.ts replays without Java. Add a case with its pattern, flags, input and
// replacement to that file, then run this; it needs a JDK, 11 or later:
//
//   node test/oracle/java-regex.ts
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export interface RegexCase {
  pattern: string;
  flags?: string;
  input: string;
  replacement?: string;
  /** Why the translation refuses a pattern that Java accepts. */
  unsupported?: string;
  /** Java's answer; null when it refuses the pattern. `replaced` is null when that failed. */
  java?: { matches: string[]; split: string[]; replaced: string | null } | null;
}

const file = fileURLToPath(new URL('../fixtures/java/regex.json', import.meta.url));
const program = fileURLToPath(new URL('./JavaRegex.java', import.meta.url));

const hex = (text: string) =>
  `_${Array.from({ length: text.length }, (_, i) => text.charCodeAt(i).toString(16).padStart(4, '0')).join('')}`;
const text = (field: string) =>
  (field.slice(1).match(/.{4}/g) ?? [])
    .map((unit) => String.fromCharCode(parseInt(unit, 16)))
    .join('');
const list = (field: string) => (field === '' ? [] : field.split(',').map(text));

const cases = JSON.parse(readFileSync(file, 'utf8')) as RegexCase[];
const answers = execFileSync('java', [program], {
  encoding: 'utf8',
  input: cases
    .map(({ pattern, flags = '', input, replacement = '' }) =>
      [pattern, flags, input, replacement].map(hex).join(' ')
    )
    .join('\n'),
})
  .trimEnd()
  .split('\n');
cases.forEach((c, i) => {
  const [ok, matches = '', split = '', replaced = ''] = (answers[i] ?? '').split(' ');
  c.java =
    ok === 'ok'
      ? {
          matches: list(matches),
          split: list(split),
          replaced: replaced === 'error' ? null : text(replaced),
        }
      : null;
});
writeFileSync(file, `${JSON.stringify(cases, null, 2)}\n`);
console.log(`Recorded ${cases.length} cases.`);
