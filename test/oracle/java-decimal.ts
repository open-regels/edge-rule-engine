// Records what java.math.BigDecimal answers (test/fixtures/java/decimal.json), which
// src/feel/decimal.test.ts replays without Java. Add a case to that file, then run this; it needs a
// JDK, 11 or later:
//
//   node test/oracle/java-decimal.ts
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export interface DecimalCase {
  op:
    | 'plus'
    | 'minus'
    | 'times'
    | 'div'
    | 'rem'
    | 'pow'
    | 'compare'
    | 'setScale'
    | 'plain'
    | 'text'
    | 'int'
    | 'precision';
  a: string;
  b?: string;
  mode?: string;
  /** Java's answer as text; null when it throws. */
  java?: string | null;
}

const file = fileURLToPath(new URL('../fixtures/java/decimal.json', import.meta.url));
const program = fileURLToPath(new URL('./JavaDecimal.java', import.meta.url));

const cases = JSON.parse(readFileSync(file, 'utf8')) as DecimalCase[];
const answers = execFileSync('java', [program], {
  encoding: 'utf8',
  input: cases.map(({ op, a, b = '-', mode = '-' }) => [op, a, b, mode].join(' ')).join('\n'),
})
  .trimEnd()
  .split('\n');
cases.forEach((c, i) => {
  c.java = answers[i] === 'error' ? null : (answers[i] as string);
});
writeFileSync(file, `${JSON.stringify(cases, null, 2)}\n`);
console.log(`Recorded ${cases.length} cases.`);
