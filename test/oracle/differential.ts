// Differential testing (docs/plan.md, phase 7): random inputs for pa_prognose_2026, evaluated by
// the reference engine and by this one, every decision compared.
//
//   node test/oracle/differential.ts [--count 200] [--seed 1] [--save 0]   (npm run fixtures:differential)
//
// A case whose answers differ is saved as a fixture under test/fixtures/cases/pa-differential/,
// with Operaton's answers recorded, so it stays in the test suite once fixed (or is listed in
// known-differences.ts). `--save n` also saves the first n cases, for a sample to keep. The engine
// is the local Operaton of compose.yaml (config.ts); the model is deployed as a test copy.
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { evaluateRest, OPERATON_REFERENCE_VERSION, parseDmn, RestError } from '../../src/index.ts';
import { engineConfig } from './config.ts';
import {
  CASES_DIR,
  type Fixture,
  type Outcome,
  readModel,
  sortKeys,
  toRestVariables,
  writeFixture,
} from './fixture.ts';
import { deploy, engineVersion } from './operaton.ts';
import { generator, randomPaInput } from './random-pa.ts';
import { answersFor, firstDifference } from './record.ts';
import { decisionIds, modelSuffix, testCopy } from './test-copy.ts';

const MODEL = 'pa_prognose_2026.dmn';
const TOP = 'pa_prognose_2026';
const OUT_DIR = join(CASES_DIR, 'pa-differential');

const { values: options } = parseArgs({
  options: {
    count: { type: 'string', default: '200' },
    seed: { type: 'string', default: '1' },
    save: { type: 'string', default: '0' },
  },
});
const count = Number(options.count);
const seed = Number(options.seed);
const save = Number(options.save);

const config = engineConfig();
const version = await engineVersion(config);
if (version !== OPERATON_REFERENCE_VERSION) {
  console.error(`The engine is Operaton ${version}, not ${OPERATON_REFERENCE_VERSION}.`);
  process.exit(1);
}

const xml = await readModel(MODEL);
const ids = decisionIds(xml);
const suffix = modelSuffix(MODEL);
await deploy(config, `edge-rule-engine-fixtures-${MODEL}`, {
  name: MODEL.replace(/\.dmn$/, `${suffix}.dmn`),
  xml: testCopy(xml, suffix),
});
const model = parseDmn(xml);

const random = generator(seed);
let differing = 0;
const errors = new Map<string, number>();
for (let index = 1; index <= count; index++) {
  const variables = randomPaInput(random);
  const name = `seed-${seed}-case-${String(index).padStart(4, '0')}`;
  const fixture: Fixture = {
    description: `Random input ${index} of seed ${seed} (test/oracle/random-pa.ts).`,
    origin: 'test/oracle/differential.ts',
    model: MODEL,
    decisions: ['*'],
    variables,
  };
  const theirs = await answersFor({ name, path: '', fixture }, ids, config);
  const top = theirs[TOP];
  if (top && 'error' in top) errors.set(name, top.error.status);

  let difference: string | null = null;
  for (const key of ids) {
    const expected = theirs[key] as Outcome;
    difference = compare(ours(key, variables), expected);
    if (difference) {
      difference = `${key}${difference}`;
      break;
    }
  }
  if (difference || index <= save) {
    await mkdir(OUT_DIR, { recursive: true });
    const kept: Fixture = {
      ...fixture,
      ...(difference
        ? { description: `${fixture.description} It differed at ${difference}.` }
        : {}),
      expected: sortKeys(theirs) as Record<string, Outcome>,
      recorded: { operaton: version, on: new Date().toISOString().slice(0, 10) },
    };
    await writeFixture(join(OUT_DIR, `${name}.json`), kept);
  }
  if (difference) {
    differing += 1;
    console.log(`✗ ${name}: differs at ${difference}, saved to pa-differential/${name}.json`);
  }
}

const failed = errors.size > 0 ? `, ${errors.size} failing on both` : '';
console.log(
  `${count - differing} of ${count} random cases (seed ${seed}) match Operaton ${version} on all ${ids.length} decisions${failed}.`
);
if (differing > 0) process.exit(1);

/** This engine's outcome, shaped as the recorder keeps Operaton's. */
function ours(key: string, variables: Fixture['variables']): Outcome {
  try {
    const result = evaluateRest(model, key, toRestVariables(variables));
    return {
      result: JSON.parse(JSON.stringify(result)) as Extract<Outcome, { result: unknown }>['result'],
    };
  } catch (error) {
    if (!(error instanceof RestError)) throw error;
    return { error: { status: error.status, type: error.type, message: error.message } };
  }
}

/** Where two outcomes differ, as the replay test compares them: a result whole, an error by status and type. */
function compare(ours: Outcome, theirs: Outcome): string | null {
  if ('error' in theirs || 'error' in ours) {
    if (!('error' in theirs)) return ': an error here, a result on Operaton';
    if (!('error' in ours)) return ': a result here, an error on Operaton';
    return ours.error.status === theirs.error.status && ours.error.type === theirs.error.type
      ? null
      : `: error ${ours.error.status} here, ${theirs.error.status} on Operaton`;
  }
  return firstDifference(theirs.result, ours.result);
}
