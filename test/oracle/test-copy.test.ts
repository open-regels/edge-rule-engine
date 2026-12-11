import { describe, expect, it } from 'vitest';

import { readModel } from './fixture.ts';
import {
  decisionIds,
  modelSuffix,
  testCopy,
  withoutDefinitionIds,
  withoutSuffix,
} from './test-copy.ts';

const MINI = `<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="defs" name="d">
  <decision id="a" name="a"><variable name="a" /></decision>
  <decision name="b" id="b"><informationRequirement><requiredDecision href="#a" /></informationRequirement>
    <informationRequirement><requiredInput href="#in" /></informationRequirement></decision>
  <inputData id="in" name="in" />
</definitions>`;

describe('decisionIds', () => {
  it('finds every decision, whatever the attribute order', () => {
    expect(decisionIds(MINI)).toEqual(['a', 'b']);
  });

  it('finds decisions under a namespace prefix', () => {
    expect(decisionIds('<dmn:decision id="x" name="x"/>')).toEqual(['x']);
  });
});

describe('testCopy', () => {
  it('suffixes decision ids, references to them and the definitions id', () => {
    const copy = testCopy(MINI, '_t');
    expect(copy).toContain('id="defs_t"');
    expect(copy).toContain('<decision id="a_t" name="a">');
    expect(copy).toContain('<decision name="b" id="b_t">');
    expect(copy).toContain('href="#a_t"');
  });

  it('leaves names, variables and input data alone', () => {
    const copy = testCopy(MINI, '_t');
    expect(copy).toContain('<variable name="a" />');
    expect(copy).toContain('href="#in"');
    expect(copy).toContain('<inputData id="in" name="in" />');
  });

  it('refuses a model without decisions', () => {
    expect(() => testCopy('<definitions id="d"/>')).toThrow(/no decisions/);
  });

  it('renames every decision of the PA model and every reference to one', async () => {
    const xml = await readModel('pa_prognose_2026.dmn');
    const ids = decisionIds(xml);
    expect(ids).toHaveLength(18);
    const copy = testCopy(xml);
    expect(decisionIds(copy)).toEqual(ids.map((id) => `${id}_ere`));
    for (const id of ids) expect(copy).not.toContain(`href="#${id}"`);
    expect(copy.match(/requiredDecision href/g)).toHaveLength(
      xml.match(/requiredDecision href/g)?.length ?? -1
    );
  });
});

describe('withoutDefinitionIds', () => {
  it('leaves the key of a decision definition id', () => {
    expect(
      withoutDefinitionIds(
        'Cannot evaluate decision s095_ere:1:332eb4b5-f555-11f1-a945-0242ac120002: Exception'
      )
    ).toBe('Cannot evaluate decision s095_ere: Exception');
  });

  it('names a bare definition id by the key of the decision evaluated', () => {
    expect(
      withoutDefinitionIds(
        'Cannot evaluate decision 22ca2c2c-f55b-11f1-a945-0242ac120002: Exception',
        'asBooleanNumber_ere_dmn-core'
      )
    ).toBe('Cannot evaluate decision asBooleanNumber_ere_dmn-core: Exception');
  });
});

describe('modelSuffix', () => {
  it('differs per model, as decision keys are global in Operaton', () => {
    expect(modelSuffix('feel-core.dmn')).not.toBe(modelSuffix('feel-builtins.dmn'));
    expect(modelSuffix('feel-core.dmn')).toBe('_ere_feel-core');
  });
});

describe('withoutSuffix', () => {
  it('names the decisions as the model does', () => {
    expect(withoutSuffix("no decision 'acties_ere' in 'pa_ere'", ['acties', 'pa'])).toBe(
      "no decision 'acties' in 'pa'"
    );
  });
});
