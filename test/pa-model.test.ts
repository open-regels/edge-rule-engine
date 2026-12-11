// Phase 2's exit test (docs/plan.md): every FEEL expression of pa_prognose_2026.dmn gives the
// answer Operaton 2.1.5 recorded for it (test/fixtures).
import { describe, expect, it } from 'vitest';

import { toJs } from '../src/feel/index.ts';
import { type FixtureFile, loadFixtures, readModel } from './oracle/fixture.ts';
import { type LiteralDecision, readInputData, readLiteralModel } from './support/literal-model.ts';

const MODEL = 'pa_prognose_2026.dmn';
const ENTRY = 'pa_prognose_2026';

const xml = await readModel(MODEL);
const decisions = readLiteralModel(xml);
const inputNames = readInputData(xml);
const fixtures = (await loadFixtures()).filter(({ fixture }) => fixture.model === MODEL);

/** The value Operaton answered for a decision of a case. */
function recorded({ fixture }: FixtureFile, id: string): unknown {
  const outcome = fixture.expected?.[id];
  if (!outcome || !('result' in outcome)) throw new Error(`No recorded result for ${id}`);
  const variable = decisions.get(id)?.variable as string;
  const entry = outcome.result[0]?.[variable];
  if (!entry) throw new Error(`The recorded result of ${id} has no variable ${variable}`);
  return entry.value;
}

/** The case's inputs as plain values: the Json variables' values. */
function inputs({ fixture }: FixtureFile): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fixture.variables).map(([k, v]) => [k, v.value]));
}

function evaluate(decision: LiteralDecision, variables: Record<string, unknown>): unknown {
  const evaluation = decision.expression.evaluate(variables);
  if (!evaluation.ok) throw new Error(`${decision.id} failed: ${evaluation.error}`);
  return toJs(evaluation.value);
}

describe('every decision of the PA model, given the recorded answers of the decisions it needs', () => {
  const perDecision = fixtures.filter(({ fixture }) => fixture.decisions.includes('*'));

  it('has cases recorded for every decision', () => {
    expect(perDecision.length).toBeGreaterThan(0);
  });

  describe.each(perDecision.map((file) => [file.name, file] as const))('%s', (_, file) => {
    it.each([...decisions.keys()])('%s', (id) => {
      const decision = decisions.get(id) as LiteralDecision;
      const variables: Record<string, unknown> = {};
      for (const input of decision.requiredInputs) {
        const name = inputNames.get(input) as string;
        variables[name] = inputs(file)[name];
      }
      for (const required of decision.requiredDecisions) {
        variables[decisions.get(required)?.variable as string] = recorded(file, required);
      }
      expect(evaluate(decision, variables)).toEqual(recorded(file, id));
    });
  });
});

describe('the entry decision, through the whole chain of decisions', () => {
  /**
   * Evaluates a decision and everything it requires, once each. Between decisions the result
   * passes as a plain value, as Operaton hands it on as a Java object.
   */
  function evaluateChain(
    file: FixtureFile,
    id: string,
    done = new Map<string, unknown>()
  ): unknown {
    if (done.has(id)) return done.get(id);
    const decision = decisions.get(id) as LiteralDecision;
    const variables: Record<string, unknown> = { ...inputs(file) };
    for (const required of decision.requiredDecisions) {
      variables[decisions.get(required)?.variable as string] = evaluateChain(file, required, done);
    }
    const value = evaluate(decision, variables);
    done.set(id, value);
    return value;
  }

  it.each(fixtures.map((file) => [file.name, file] as const))('%s', (_, file) => {
    expect(evaluateChain(file, ENTRY)).toEqual(recorded(file, ENTRY));
  });
});
