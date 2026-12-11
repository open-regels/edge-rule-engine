// Every committed case is complete and recorded, without needing Operaton: the replay against
// the engine itself starts in phase 3 (docs/plan.md).
import { describe, expect, it } from 'vitest';

import { OPERATON_REFERENCE_VERSION } from '../src/index.ts';
import { loadFixtures, readModel } from './oracle/fixture.ts';
import { decisionIds } from './oracle/test-copy.ts';

const fixtures = await loadFixtures();

describe('fixtures', () => {
  it('exist', () => {
    expect(fixtures.length).toBeGreaterThan(0);
  });

  describe.each(fixtures.map((file) => [file.name, file] as const))('%s', (_, { fixture }) => {
    it('describes itself and names its origin', () => {
      expect(fixture.description).toMatch(/\S/);
      expect(fixture.origin).toMatch(/\S/);
    });

    it('names decisions its model has', async () => {
      const ids = decisionIds(await readModel(fixture.model));
      expect(fixture.decisions.length).toBeGreaterThan(0);
      for (const d of fixture.decisions) expect(d === '*' || ids.includes(d), d).toBe(true);
    });

    it(`is recorded on Operaton ${OPERATON_REFERENCE_VERSION} for each of its decisions`, async () => {
      const ids = decisionIds(await readModel(fixture.model));
      const decisions = fixture.decisions.flatMap((d) => (d === '*' ? ids : [d]));
      expect(fixture.recorded?.operaton).toBe(OPERATON_REFERENCE_VERSION);
      expect(Object.keys(fixture.expected ?? {}).sort()).toEqual([...decisions].sort());
    });
  });
});
