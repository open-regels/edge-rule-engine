// Checks the branch coverage per file against the floor and the ratchet.
//
//   node scripts/check-coverage.mjs coverage/coverage-summary.json coverage-ratchet.json
//
// The first file is Vitest's json-summary report. Every measured file must reach the floor (90%).
// A file in the ratchet, which maps a file to the coverage it had when it was listed, must not fall
// below that number instead; once it reaches the floor it must leave the list, so the list only
// shrinks. Percentages are compared at one decimal, rounded down. A file of which no line runs fails
// too: without branches it would count as 100%.
//
// Ported from scripts/check-coverage.py in open-regels/cprmv (ba31b3b). Differences: it reads
// Vitest's report instead of coverage.py's, and takes the branches' percentage, not the lines'.
//
// Exit 0 when everything passes, 1 with the problems on stderr, 2 when it could not check.
import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const FLOOR = 90;

// Through a string: 64.1 * 10 is 640.9999999999999, which would round down to 64.0.
const oneDecimal = (percent) => Math.floor(Number((percent * 10).toFixed(6))) / 10;

/** The problems with the report against the floor and the ratchet; empty when it passes. */
export function check(summary, ratchet, floor = FLOOR) {
  const problems = [];
  const measured = new Map(
    Object.entries(summary)
      .filter(([name]) => name !== 'total')
      .map(([name, { branches }]) => [name, oneDecimal(branches.pct)])
      .sort(([a], [b]) => (a < b ? -1 : 1))
  );
  for (const [name, percent] of measured) {
    const shown = `${name}: ${percent.toFixed(1)}%`;
    if (Object.hasOwn(ratchet, name)) {
      if (percent >= floor) problems.push(`${shown} reaches ${floor}%; remove it from the ratchet`);
      else if (percent < ratchet[name]) {
        problems.push(`${shown} is below its ratchet ${ratchet[name].toFixed(1)}%`);
      }
    } else if (percent < floor) {
      problems.push(`${shown} is below ${floor}%`);
    }
  }
  for (const [name, { lines }] of Object.entries(summary)) {
    if (name !== 'total' && lines?.total > 0 && lines.covered === 0) {
      problems.push(`${name}: no test runs any of it`);
    }
  }
  for (const name of Object.keys(ratchet).sort()) {
    if (!measured.has(name)) problems.push(`${name}: listed in the ratchet but not measured`);
  }
  return problems;
}

function main([summaryPath, ratchetPath]) {
  if (!summaryPath || !ratchetPath) {
    console.error('usage: check-coverage.mjs <coverage-summary.json> <coverage-ratchet.json>');
    return 2;
  }
  let summary;
  let ratchet;
  try {
    const root = fileURLToPath(new URL('..', import.meta.url));
    summary = Object.fromEntries(
      Object.entries(JSON.parse(readFileSync(summaryPath, 'utf8'))).map(([name, data]) => [
        name === 'total' ? name : relative(root, name).replaceAll('\\', '/'),
        data,
      ])
    );
    ratchet = JSON.parse(readFileSync(ratchetPath, 'utf8'));
  } catch (error) {
    console.error(`check-coverage: ${error.message}`);
    return 2;
  }
  if (Object.keys(summary).length < 2) {
    console.error('check-coverage: the report measures no files.');
    return 2;
  }
  const problems = check(summary, ratchet);
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) return 1;
  const listed = Object.keys(ratchet).length;
  console.log(`Branch coverage: every file reaches ${FLOOR}% or its ratchet (${listed} listed).`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
