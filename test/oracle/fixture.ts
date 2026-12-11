// The fixture format: one JSON file per case under test/fixtures/cases/<model>/, holding the
// inputs and what Operaton answered for them (test/fixtures/README.md).
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

export const FIXTURES_DIR = new URL('../fixtures/', import.meta.url).pathname;
export const MODELS_DIR = join(FIXTURES_DIR, 'models');
export const CASES_DIR = join(FIXTURES_DIR, 'cases');

/** Operaton's REST value types, as far as fixtures use them. */
export type VariableType =
  'Json' | 'String' | 'Boolean' | 'Integer' | 'Long' | 'Double' | 'Date' | 'Null';

/**
 * A variable as Operaton's REST API takes it, except that the value of a Json variable is kept
 * as JSON in the fixture, so it can be read and reviewed. The recorder sends it as JSON text,
 * as the REST API needs (`toRestVariables`).
 */
export interface FixtureVariable {
  type: VariableType;
  value: unknown;
}

/** What Operaton answered when one decision was evaluated. */
export type Outcome =
  | { result: Record<string, { type: unknown; value: unknown; valueInfo: unknown }>[] }
  | { error: { status: number; type: string | null; message: string | null } };

export interface Fixture {
  /** What the case shows, in one sentence. */
  description: string;
  /** Where the case comes from: a test of another repository, a ruling, … */
  origin: string;
  /** A file in test/fixtures/models/. */
  model: string;
  /** Decision ids to evaluate; `"*"` means every decision of the model, in document order. */
  decisions: string[];
  variables: Record<string, FixtureVariable>;
  /** Per decision id what Operaton answered: written by the recorder, never by hand. */
  expected?: Record<string, Outcome>;
  /** The engine the answers came from, and the day they last changed. */
  recorded?: { operaton: string; on: string };
}

export interface FixtureFile {
  /** The path relative to test/fixtures/cases/, e.g. `pa_prognose_2026/bram.json`. */
  name: string;
  path: string;
  fixture: Fixture;
}

/** Every fixture under test/fixtures/cases/, sorted by name. */
export async function loadFixtures(dir: string = CASES_DIR): Promise<FixtureFile[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
  return Promise.all(
    files.map(async (path) => ({
      name: path.slice(dir.length).replace(/^\/+/, ''),
      path,
      fixture: JSON.parse(await readFile(path, 'utf8')) as Fixture,
    }))
  );
}

export function readModel(model: string): Promise<string> {
  if (basename(model) !== model) throw new Error(`A model is a file name, not ${model}`);
  return readFile(join(MODELS_DIR, model), 'utf8');
}

/** The variables as Operaton's REST API takes them: a Json value as JSON text. */
export function toRestVariables(
  variables: Record<string, FixtureVariable>
): Record<string, { type: VariableType; value: unknown }> {
  return Object.fromEntries(
    Object.entries(variables).map(([name, { type, value }]) => [
      name,
      { type, value: type === 'Json' ? JSON.stringify(value) : value },
    ])
  );
}

/**
 * The value with the keys of every object sorted, so a fixture written twice is the same file
 * and a diff shows only what changed. Operaton's JSON objects have no meaningful key order; the
 * order of lists is kept.
 */
export function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, sortKeys((value as Record<string, unknown>)[key])])
    );
  }
  return value;
}

/** Writes a fixture in the form every fixture has: two-space indent, a final newline. */
export async function writeFixture(path: string, fixture: Fixture): Promise<void> {
  const ordered: Fixture = {
    description: fixture.description,
    origin: fixture.origin,
    model: fixture.model,
    decisions: fixture.decisions,
    variables: fixture.variables,
    ...(fixture.expected && { expected: sortKeys(fixture.expected) as Record<string, Outcome> }),
    ...(fixture.recorded && { recorded: fixture.recorded }),
  };
  await writeFile(path, `${JSON.stringify(ordered, null, 2)}\n`);
}

/**
 * Parses Operaton's JSON and refuses a number a JavaScript number cannot hold exactly. Java
 * writes a double with at most 17 significant digits, which a JavaScript number holds exactly;
 * more digits mean a BigDecimal, which a fixture must not silently round. Needs JSON.parse's
 * source text access (Node 21 and later).
 */
export function parseExactJson(text: string): unknown {
  return JSON.parse(text, (key, value: unknown, context?: { source?: string }) => {
    if (typeof value === 'number' && context?.source !== undefined) {
      const digits = significantDigits(context.source);
      if (digits > 17) {
        throw new Error(
          `The engine answered ${context.source} at "${key}", ${digits} significant digits: more ` +
            'than a JavaScript number holds. The fixture format must change to keep it exactly.'
        );
      }
    }
    return value;
  });
}

/** The significant digits of a JSON number's text: `0.0012300` has 5, `1.5E10` has 2. */
export function significantDigits(source: string): number {
  const mantissa = source.replace(/^-/, '').split(/[eE]/)[0] ?? '';
  const digits = mantissa.replace('.', '').replace(/^0+/, '');
  return mantissa.includes('.') ? digits.length : digits.replace(/0+$/, '').length || 1;
}
