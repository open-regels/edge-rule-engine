// Milestone M1 (docs/plan.md, phase 3): every recorded case, evaluated through the REST adapter,
// gives Operaton 2.1.5's answer: the same response body, or an error with the same status.
import { describe, expect, it } from 'vitest';

import { type DmnModel, evaluateRest, parseDmn, RestError } from '../src/index.ts';
import { loadFixtures, readModel, toRestVariables } from './oracle/fixture.ts';
import { KNOWN_DIFFERENCES } from './oracle/known-differences.ts';

const fixtures = await loadFixtures();
const models = new Map<string, DmnModel>();
for (const model of new Set(fixtures.map(({ fixture }) => fixture.model))) {
  models.set(model, parseDmn(await readModel(model)));
}

const outcomes = fixtures.flatMap(({ name, fixture }) => {
  const model = models.get(fixture.model) as DmnModel;
  const keys = fixture.decisions.includes('*') ? [...model.decisions.keys()] : fixture.decisions;
  return keys.map((key) => ({ name: `${name} ${key}`, model, key, fixture }));
});

describe('every recorded outcome', () => {
  it('covers every model and case', () => {
    expect(models.size).toBeGreaterThanOrEqual(2);
    expect(outcomes.length).toBeGreaterThan(fixtures.length);
  });

  it.each(outcomes)('$name', ({ name, model, key, fixture }) => {
    const expected = fixture.expected?.[key];
    if (!expected) throw new Error(`${key} is not recorded`);
    const evaluate = () => evaluateRest(model, key, toRestVariables(fixture.variables));
    if ('error' in expected) {
      expect(evaluate).toThrow(RestError);
      try {
        evaluate();
      } catch (error) {
        expect((error as RestError).status).toBe(expected.error.status);
        expect((error as RestError).type).toBe(expected.error.type);
      }
      return;
    }
    const known = KNOWN_DIFFERENCES.get(name);
    if (known) {
      const ours = evaluate()[0]?.[key]?.value;
      expect(ours, known.reason).toEqual(known.ours);
      expect(expected.result[0]?.[key]?.value, 'Operaton now agrees').not.toEqual(known.ours);
      return;
    }
    expect(evaluate()).toEqual(expected.result);
  });
});
