// A performance benchmark (docs/plan.md, phase 7): how long parsing a model and evaluating its
// decisions take, cold and warm. It reports; it does not fail, as timings depend on the machine.
//
//   npm run bench [-- --rounds 200]
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { evaluateRest, parseDmn, parseExpression } from '../src/index.ts';

const { values } = parseArgs({ options: { rounds: { type: 'string', default: '200' } } });
const rounds = Number(values.rounds);
const root = new URL('..', import.meta.url).pathname;
const fixtures = join(root, 'test/fixtures');

/** The REST variables of a fixture: a Json value as JSON text, as the recorder sends it. */
const restVariables = (variables) =>
  Object.fromEntries(
    Object.entries(variables).map(([name, { type, value }]) => [
      name,
      { type, value: type === 'Json' ? JSON.stringify(value) : value },
    ])
  );

const cases = (dir) =>
  readdirSync(join(fixtures, 'cases', dir))
    .filter((file) => file.endsWith('.json'))
    .map((file) => JSON.parse(readFileSync(join(fixtures, 'cases', dir, file), 'utf8')));

function time(run) {
  const start = performance.now();
  run();
  return performance.now() - start;
}

function stats(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  return { median: at(0.5), p95: at(0.95), max: sorted.at(-1) };
}

const ms = (n) => `${n.toFixed(n < 1 ? 3 : 2)} ms`;
const rows = [];

function benchModel(label, modelFile, caseDir, keys) {
  const xml = readFileSync(join(fixtures, 'models', modelFile), 'utf8');
  let model;
  const parse = time(() => (model = parseDmn(xml)));
  const inputs = cases(caseDir).map(({ variables }) => restVariables(variables));
  const decisions = keys ?? [...model.decisions.keys()];
  // The first evaluation compiles the FEEL each decision uses.
  const first = time(() => {
    for (const key of decisions) tryEvaluate(model, key, inputs[0]);
  });
  const samples = [];
  for (let round = 0; round < rounds; round++) {
    const variables = inputs[round % inputs.length];
    samples.push(
      time(() => {
        for (const key of decisions) tryEvaluate(model, key, variables);
      })
    );
  }
  const { median, p95, max } = stats(samples);
  rows.push([label, ms(parse), ms(first), ms(median), ms(p95), ms(max)]);
}

function tryEvaluate(model, key, variables) {
  try {
    evaluateRest(model, key, variables);
  } catch {
    // A recorded failure is evaluated as much as a result.
  }
}

benchModel('pa_prognose_2026 (top)', 'pa_prognose_2026.dmn', 'pa_prognose_2026', [
  'pa_prognose_2026',
]);
benchModel('dmn-tables (65 tables)', 'dmn-tables.dmn', 'dmn-tables');
benchModel('TCK 0020 vacation days', 'tck-0020-vacation-days.dmn', 'tck/0020-vacation-days');

const FEEL = 'sum(for x in 1..100 return if modulo(x, 3) = 0 then round half up(x / 7, 2) else x)';
let expression;
const parseFeel = time(() => (expression = parseExpression(FEEL)));
const feel = [];
for (let round = 0; round < rounds; round++) feel.push(time(() => expression.evaluate()));
{
  const { median, p95, max } = stats(feel);
  rows.push(['FEEL: a 100-step for loop', ms(parseFeel), '', ms(median), ms(p95), ms(max)]);
}

const header = ['', 'parse', 'first evaluation', 'median', 'p95', 'max'];
const widths = header.map((h, i) => Math.max(h.length, ...rows.map((row) => row[i].length)));
const line = (cells) => cells.map((cell, i) => cell.padEnd(widths[i])).join('  ');
console.log(
  `Node ${process.version}, ${rounds} rounds; warm evaluations of every decision listed.`
);
console.log(line(header));
for (const row of rows) console.log(line(row));
