// Every expression of test/fixtures/snippets/*.json gives what Operaton 2.1.5 answered for it:
// the value, or a failed evaluation.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { type Evaluation, FeelSyntaxError, parseExpression, toJs } from '../src/feel/index.ts';
import { FIXTURES_DIR, loadFixtures } from './oracle/fixture.ts';
import { KNOWN_DIFFERENCES } from './oracle/known-differences.ts';
import { type Snippet, snippetId } from './oracle/snippet-model.ts';

const SNIPPETS_DIR = join(FIXTURES_DIR, 'snippets');
const fixtures = await loadFixtures();

const sets = await Promise.all(
  (await readdir(SNIPPETS_DIR))
    .filter((file) => file.endsWith('.json'))
    .map(async (file) => {
      const name = file.slice(0, -'.json'.length);
      const snippets = JSON.parse(await readFile(join(SNIPPETS_DIR, file), 'utf8')) as Snippet[];
      const recorded = fixtures.find((f) => f.name === `${name}/all.json`)?.fixture.expected ?? {};
      return { name, snippets, recorded };
    })
);

/** Evaluates as Operaton does: an expression that is not FEEL fails its evaluation. */
function evaluate(expression: string): Evaluation {
  try {
    return parseExpression(expression).evaluate();
  } catch (error) {
    if (!(error instanceof FeelSyntaxError)) throw error;
    return { ok: false, error: error.message, failures: [] };
  }
}

describe.each(sets)('snippets/$name.json', ({ name, snippets, recorded }) => {
  it('is recorded for every expression', () => {
    expect(Object.keys(recorded)).toHaveLength(snippets.length);
  });

  it.each(snippets.map((snippet, i) => ({ ...snippet, id: snippetId(i + 1) })))(
    '$id: $expression',
    ({ id, expression }) => {
      const outcome = recorded[id];
      const known = KNOWN_DIFFERENCES.get(`${name}/all.json ${id}`);
      if (!outcome) throw new Error(`${id} is not recorded`);
      const evaluation = evaluate(expression);
      if ('error' in outcome) {
        expect(evaluation.ok, 'Operaton failed this evaluation').toBe(false);
        return;
      }
      if (!evaluation.ok) throw new Error(`failed here, not in Operaton: ${evaluation.error}`);
      if (known) {
        expect(toJs(evaluation.value), known.reason).toEqual(known.ours);
        expect(outcome.result[0]?.[id]?.value, 'Operaton now agrees').not.toEqual(known.ours);
        return;
      }
      expect(toJs(evaluation.value)).toEqual(outcome.result[0]?.[id]?.value);
    }
  );
});
