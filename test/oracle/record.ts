// Records, or checks, what the reference engine answers for every fixture.
//
//   node test/oracle/record.ts record [filter …]   writes each fixture's `expected` (npm run fixtures:record)
//   node test/oracle/record.ts check  [filter …]   compares, writes nothing (npm run fixtures:check)
//
// A filter keeps the fixtures whose name contains it. The engine is the local Operaton of
// compose.yaml unless OPERATON_BASE_URL names another, which must also be on localhost
// (config.ts). Models are deployed as test copies (test-copy.ts), never under their own keys.
//
// `record` refuses an engine of another version than the one the engine under test reproduces
// (OPERATON_REFERENCE_VERSION in src/index.ts), unless --any-version is given; a fixture keeps
// the day it was recorded until its answers change.
import { isDeepStrictEqual } from 'node:util';

import { OPERATON_REFERENCE_VERSION } from '../../src/index.ts';
import { engineConfig } from './config.ts';
import {
  type Fixture,
  type FixtureFile,
  loadFixtures,
  type Outcome,
  readModel,
  sortKeys,
  toRestVariables,
  writeFixture,
} from './fixture.ts';
import { deploy, engineVersion, evaluate } from './operaton.ts';
import {
  decisionIds,
  modelSuffix,
  testCopy,
  withoutDefinitionIds,
  withoutSuffix,
} from './test-copy.ts';

type Mode = 'record' | 'check';

const DEPLOYMENT_PREFIX = 'edge-rule-engine-fixtures-';

function usage(): never {
  console.error('Usage: node test/oracle/record.ts record|check [--any-version] [filter …]');
  process.exit(2);
}

/** The first place two values differ, as a path, or null when they are equal. */
export function firstDifference(a: unknown, b: unknown, path = ''): string | null {
  if (isDeepStrictEqual(a, b)) return null;
  if (a !== null && b !== null && typeof a === 'object' && typeof b === 'object') {
    if (Array.isArray(a) !== Array.isArray(b)) return path || '(root)';
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const key of [...keys].sort()) {
      const sub = Array.isArray(a) ? `${path}[${key}]` : `${path}.${key}`;
      const found = firstDifference(
        (a as Record<string, unknown>)[key],
        (b as Record<string, unknown>)[key],
        sub
      );
      if (found) return found;
    }
  }
  return path || '(root)';
}

function show(value: unknown): string {
  const text = JSON.stringify(value);
  return text === undefined ? 'nothing' : text.length > 120 ? `${text.slice(0, 117)}…` : text;
}

function valueAt(value: unknown, path: string): unknown {
  const steps = path.match(/[^.[\]]+/g) ?? [];
  return steps.reduce<unknown>(
    (at, step) =>
      at !== null && typeof at === 'object' ? (at as Record<string, unknown>)[step] : undefined,
    value
  );
}

async function main() {
  const args = process.argv.slice(2);
  const mode = args[0];
  if (mode !== 'record' && mode !== 'check') usage();
  const anyVersion = args.includes('--any-version');
  const filters = args.slice(1).filter((arg) => arg !== '--any-version');

  const config = engineConfig();
  const version = await engineVersion(config);
  if (version !== OPERATON_REFERENCE_VERSION) {
    const note = `The engine is Operaton ${version}; the fixtures are for ${OPERATON_REFERENCE_VERSION}.`;
    if ((mode as Mode) === 'record' && !anyVersion) {
      console.error(`${note} Record with --any-version only to compare versions on purpose.`);
      process.exit(1);
    }
    console.warn(note);
  }

  const all = await loadFixtures();
  const selected = all.filter(
    ({ name }) => filters.length === 0 || filters.some((f) => name.includes(f))
  );
  if (selected.length === 0) {
    console.error('No fixture matches.');
    process.exit(1);
  }

  // Each model once, as a test copy.
  const ids = new Map<string, string[]>();
  for (const model of new Set(selected.map(({ fixture }) => fixture.model))) {
    const xml = await readModel(model);
    ids.set(model, decisionIds(xml));
    const suffix = modelSuffix(model);
    await deploy(config, `${DEPLOYMENT_PREFIX}${model}`, {
      name: model.replace(/\.dmn$/, `${suffix}.dmn`),
      xml: testCopy(xml, suffix),
    });
  }

  let changed = 0;
  let differing = 0;
  for (const file of selected) {
    const answers = await answersFor(file, ids.get(file.fixture.model) ?? [], config);
    const before = file.fixture.expected;
    const difference = firstDifference(before, answers);
    if (difference === null) continue;

    if ((mode as Mode) === 'check') {
      differing += 1;
      console.log(
        `✗ ${file.name}: differs at ${difference}\n` +
          `    recorded: ${show(valueAt(before, difference))}\n` +
          `    engine:   ${show(valueAt(answers, difference))}`
      );
    } else {
      changed += 1;
      const fixture: Fixture = {
        ...file.fixture,
        expected: answers,
        recorded: { operaton: version, on: new Date().toISOString().slice(0, 10) },
      };
      await writeFixture(file.path, fixture);
      console.log(`${before ? '~ updated' : '+ recorded'} ${file.name}`);
    }
  }

  if (mode === 'check') {
    console.log(
      `${selected.length - differing} of ${selected.length} fixtures match Operaton ${version}.`
    );
    if (differing > 0) process.exit(1);
  } else {
    console.log(`${changed} of ${selected.length} fixtures written; the others were unchanged.`);
  }
}

export async function answersFor(
  { name, fixture }: FixtureFile,
  modelIds: string[],
  config: ReturnType<typeof engineConfig>
): Promise<Record<string, Outcome>> {
  const decisions = fixture.decisions.flatMap((d) => (d === '*' ? modelIds : [d]));
  const unknown = decisions.filter((d) => !modelIds.includes(d));
  if (unknown.length > 0) {
    throw new Error(`${name}: ${fixture.model} has no decision ${unknown.join(', ')}`);
  }
  const variables = toRestVariables(fixture.variables);
  const suffix = modelSuffix(fixture.model);
  const answers: Record<string, Outcome> = {};
  for (const decision of decisions) {
    const outcome = await evaluate(config, `${decision}${suffix}`, variables);
    answers[decision] =
      'error' in outcome
        ? {
            error: {
              ...outcome.error,
              message:
                outcome.error.message === null
                  ? null
                  : withoutSuffix(
                      withoutDefinitionIds(outcome.error.message, `${decision}${suffix}`),
                      modelIds,
                      suffix
                    ),
            },
          }
        : outcome;
  }
  return sortKeys(answers) as Record<string, Outcome>;
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error((error as Error).message);
    process.exit(1);
  });
}
