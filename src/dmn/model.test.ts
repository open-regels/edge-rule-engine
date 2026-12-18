// What a DMN model is allowed to be, and the API around a decision's evaluation. What decisions
// give is tested against Operaton's recorded answers (test/fixtures-replay.test.ts).
import { describe, expect, it } from 'vitest';

import { UnsupportedError } from '../feel/compile.ts';
import {
  DecisionEvaluationError,
  DecisionNotFoundError,
  DmnModelError,
  parseDmn,
} from './model.ts';

const DMN13 = 'https://www.omg.org/spec/DMN/20191111/MODEL/';

interface Spec {
  id: string;
  text?: string;
  requires?: string[];
  typeRef?: string;
  language?: string;
  body?: string;
}

function model(decisions: Spec[], { ns = DMN13, attributes = '' } = {}): string {
  const xml = decisions.map(({ id, text = '1', requires = [], typeRef, language, body }) => {
    const variable = `<variable name="${id}"${typeRef ? ` typeRef="${typeRef}"` : ''}/>`;
    const requirements = requires
      .map(
        (r) => `<informationRequirement><requiredDecision href="#${r}"/></informationRequirement>`
      )
      .join('');
    const logic =
      body ??
      `<literalExpression${language ? ` expressionLanguage="${language}"` : ''}><text>${text}</text></literalExpression>`;
    return `<decision id="${id}">${variable}${requirements}${logic}</decision>`;
  });
  return `<definitions xmlns="${ns}" id="m" name="M"${attributes}>${xml.join('')}</definitions>`;
}

describe('parseDmn', () => {
  it('reads the decisions in the order of the model, with their requirements', () => {
    const dmn = parseDmn(
      model([{ id: 'top', requires: ['a', 'b'] }, { id: 'a' }, { id: 'b', requires: ['a'] }])
    );
    expect(dmn.key).toBe('m');
    expect([...dmn.decisions.keys()]).toEqual(['top', 'a', 'b']);
    expect(dmn.decisions.get('top')?.requiredDecisions.map((d) => d.key)).toEqual(['a', 'b']);
  });

  it.each([
    'http://www.omg.org/spec/DMN/20151101/dmn.xsd',
    'http://www.omg.org/spec/DMN/20180521/MODEL/',
    'https://www.omg.org/spec/DMN/20230324/MODEL/',
  ])('reads the namespace %s', (ns) => {
    expect(parseDmn(model([{ id: 'a' }], { ns })).decisions.size).toBe(1);
  });

  it('refuses XML that is not DMN', () => {
    expect(() => parseDmn('<definitions id="x"/>')).toThrow(DmnModelError);
  });

  it('refuses definitions without an id', () => {
    expect(() => parseDmn(`<definitions xmlns="${DMN13}"/>`)).toThrow('no id');
  });

  it('refuses a loop of requirements', () => {
    expect(() =>
      parseDmn(
        model([
          { id: 'a', requires: ['b'] },
          { id: 'b', requires: ['c'] },
          { id: 'c', requires: ['a'] },
        ])
      )
    ).toThrow('a loop');
  });

  it('refuses a requirement of a decision the model does not have', () => {
    expect(() => parseDmn(model([{ id: 'a', requires: ['nowhere'] }]))).toThrow(DmnModelError);
  });

  it('skips a decision without decision logic, as Operaton does', () => {
    const dmn = parseDmn(model([{ id: 'a' }, { id: 'empty', body: '' }]));
    expect([...dmn.decisions.keys()]).toEqual(['a']);
  });

  it('refuses a literal expression decision without a variable', () => {
    const xml = `<definitions xmlns="${DMN13}" id="m"><decision id="a"><literalExpression><text>1</text></literalExpression></decision></definitions>`;
    expect(() => parseDmn(xml)).toThrow('no variable name');
  });

  it.each([
    ['a boxed context', '<context/>', 'context'],
    ['an invocation', '<invocation/>', 'invocation'],
  ])('refuses %s', (_, body, message) => {
    expect(() => parseDmn(model([{ id: 'a', body }]))).toThrow(UnsupportedError);
    expect(() => parseDmn(model([{ id: 'a', body }]))).toThrow(message);
  });

  it('refuses a business knowledge model requirement', () => {
    const xml = model([
      {
        id: 'a',
        body: '<knowledgeRequirement><requiredKnowledge href="#bkm"/></knowledgeRequirement><literalExpression><text>1</text></literalExpression>',
      },
    ]);
    expect(() => parseDmn(xml)).toThrow('business knowledge model');
  });

  it('refuses an expression language other than FEEL', () => {
    expect(() => parseDmn(model([{ id: 'a', language: 'javascript' }]))).toThrow("'javascript'");
    expect(() =>
      parseDmn(model([{ id: 'a' }], { attributes: ' expressionLanguage="juel"' }))
    ).toThrow("'juel'");
  });

  it('takes FEEL under any of its names', () => {
    for (const language of ['feel', 'FEEL', 'https://www.omg.org/spec/DMN/20191111/FEEL/']) {
      expect(parseDmn(model([{ id: 'a', language }])).decisions.size).toBe(1);
    }
    const global = ' expressionLanguage="http://www.omg.org/spec/FEEL/20140401"';
    expect(parseDmn(model([{ id: 'a' }], { attributes: global })).decisions.size).toBe(1);
  });

  it("converts by typeRef 'date' what Operaton converts to a java.util.Date", () => {
    const dmn = parseDmn(
      model([
        { id: 'a', typeRef: 'date', text: 'date and time("2020-01-01T10:30:00")' },
        { id: 'b', typeRef: 'date', text: 'date("2020-01-01")' },
      ])
    );
    expect(dmn.evaluateDecision('a').typedResultList[0]?.get('a')?.type).toBe('Date');
    expect(() => dmn.evaluateDecision('b')).toThrow(DecisionEvaluationError);
  });

  it('refuses a requirement from another model', () => {
    const body =
      '<informationRequirement><requiredDecision href="other.dmn#b"/></informationRequirement><literalExpression><text>1</text></literalExpression>';
    expect(() => parseDmn(model([{ id: 'a', body }]))).toThrow('another model');
  });
});

describe('evaluateDecision', () => {
  it('takes plain JavaScript values and gives them back', () => {
    const dmn = parseDmn(model([{ id: 'total', text: 'sum(items.price) * rate' }]));
    const result = dmn.evaluateDecision('total', {
      items: [{ price: 1.1 }, { price: 2.2 }],
      rate: 2,
    });
    expect(result.singleEntry()).toBe(6.6);
    expect(result.singleResult()).toEqual({ total: 6.6 });
    expect(result.resultList).toEqual([{ total: 6.6 }]);
  });

  it('takes the variables as a Map too', () => {
    const dmn = parseDmn(model([{ id: 'a', text: 'x + 1' }]));
    expect(dmn.evaluateDecision('a', new Map([['x', 1]])).singleEntry()).toBe(2);
  });

  it('evaluates a decision required twice once', () => {
    const dmn = parseDmn(
      model([
        { id: 'top', text: 'left + right', requires: ['left', 'right'] },
        { id: 'left', text: 'base', requires: ['base'] },
        { id: 'right', text: 'base', requires: ['base'] },
        { id: 'base', text: 'if missing = null then 1 else 2' },
      ])
    );
    const result = dmn.evaluateDecision('top');
    expect(result.singleEntry()).toBe(2);
    // Each evaluation of base records the missing variable: once.
    expect(result.failures.map((f) => f.decision)).toEqual(['base']);
  });

  it('reports what feel-scala records without failing, per decision', () => {
    const dmn = parseDmn(
      model([
        { id: 'a', text: 'b + nope', requires: ['b'] },
        { id: 'b', text: 'x' },
      ])
    );
    const result = dmn.evaluateDecision('a');
    expect(result.singleEntry()).toBeNull();
    expect(result.failures).toEqual([
      { decision: 'b', failures: [expect.objectContaining({ type: 'NO_VARIABLE_FOUND' })] },
      {
        decision: 'a',
        failures: expect.arrayContaining([expect.objectContaining({ type: 'NO_VARIABLE_FOUND' })]),
      },
    ]);
  });

  it('fails with the decision that failed', () => {
    const dmn = parseDmn(
      model([
        { id: 'a', text: 'b', requires: ['b'] },
        { id: 'b', text: '{}.f(1)' },
      ])
    );
    expect(() => dmn.evaluateDecision('a')).toThrow(DecisionEvaluationError);
    try {
      dmn.evaluateDecision('a');
    } catch (error) {
      expect((error as DecisionEvaluationError).decision).toBe('b');
    }
  });

  it('fails when a result does not fit its typeRef', () => {
    const dmn = parseDmn(model([{ id: 'a', text: '2.5', typeRef: 'integer' }]));
    expect(() => dmn.evaluateDecision('a')).toThrow(
      "Invalid value '2.5' for clause with type 'integer'"
    );
  });

  it('fails on an unknown decision', () => {
    expect(() => parseDmn(model([{ id: 'a' }])).evaluateDecision('b')).toThrow(
      DecisionNotFoundError
    );
  });

  it('compiles an expression when it is first evaluated, failing it as Operaton does', () => {
    const dmn = parseDmn(
      model([
        { id: 'good', text: '1' },
        { id: 'bad', text: '1 +' },
      ])
    );
    expect(dmn.evaluateDecision('good').singleEntry()).toBe(1);
    expect(() => dmn.evaluateDecision('bad')).toThrow(DecisionEvaluationError);
    expect(() => dmn.evaluateDecision('bad')).toThrow(/Invalid FEEL/);
  });
});

/** A decision table: inputs as [expression, typeRef?], outputs as names, rules as entry texts. */
function table(
  id: string,
  {
    attributes = '',
    inputs = ['n'],
    outputs = ['v'] as (string | null)[],
    rules = [] as string[][],
    entryLanguage = '',
  } = {}
): Spec {
  const inputXml = inputs
    .map(
      (text, i) =>
        `<input id="${id}_in${i}"><inputExpression><text>${text}</text></inputExpression></input>`
    )
    .join('');
  const outputXml = outputs
    .map((name, i) => `<output id="${id}_out${i}"${name === null ? '' : ` name="${name}"`}/>`)
    .join('');
  const ruleXml = rules
    .map(
      (entries, r) =>
        `<rule id="${id}_rule${r}">` +
        entries
          .map((text, i) =>
            i < inputs.length
              ? `<inputEntry${entryLanguage}><text>${text}</text></inputEntry>`
              : `<outputEntry><text>${text}</text></outputEntry>`
          )
          .join('') +
        '</rule>'
    )
    .join('');
  return {
    id,
    body: `<decisionTable id="${id}_table" ${attributes.trim()}>${inputXml}${outputXml}${ruleXml}</decisionTable>`,
  };
}

describe('decision tables', () => {
  it.each([
    [
      'hitPolicy="PRIORITY"',
      "The hit policy 'PRIORITY' of decision table 'a_table' is not supported.",
    ],
    ['hitPolicy="OUTPUT ORDER"', "The hit policy 'OUTPUT ORDER'"],
    ['hitPolicy="FIRST" aggregation="SUM"', "The hit policy 'FIRST SUM'"],
    ['aggregation="SUM"', "The hit policy 'UNIQUE SUM'"],
    ['hitPolicy="SOME"', "unknown hit policy 'SOME'"],
    ['hitPolicy="COLLECT" aggregation="AVG"', "unknown aggregation 'AVG'"],
  ])('refuses %s, as Operaton refuses to deploy it', (attributes, message) => {
    expect(() => parseDmn(model([table('a', { attributes })]))).toThrow(DmnModelError);
    expect(() => parseDmn(model([table('a', { attributes })]))).toThrow(message);
  });

  it('refuses a compound output without a name, or with a name twice', () => {
    expect(() => parseDmn(model([table('a', { outputs: ['x', null] })]))).toThrow(
      "has a compound output but output 'a_out1' does not have an output name"
    );
    expect(() => parseDmn(model([table('a', { outputs: ['x', 'x'] })]))).toThrow(
      "name of output 'a_out1' is duplicate"
    );
  });

  it('refuses a rule whose entries do not match the inputs and outputs', () => {
    expect(() => parseDmn(model([table('a', { rules: [['-']] })]))).toThrow(
      "The number of outputs '1' and output entries differ '0' for rule 'a_rule0'."
    );
    expect(() =>
      parseDmn(model([table('a', { inputs: ['n', 'm', 'o'], rules: [['-', '1']] })]))
    ).toThrow("The number of inputs '3' and input entries differ '2'");
  });

  it('refuses an input entry in another expression language', () => {
    const spec = table('a', {
      rules: [['&lt; 1', '1']],
      entryLanguage: ' expressionLanguage="juel"',
    });
    expect(() => parseDmn(model([spec]))).toThrow(UnsupportedError);
  });

  it('reads the table: hit policy, inputs, outputs and rules', () => {
    const dmn = parseDmn(
      model([
        table('a', { attributes: ' hitPolicy="COLLECT" aggregation="MAX"', rules: [['-', '1']] }),
      ])
    );
    const decision = dmn.decisions.get('a');
    expect(decision?.variable).toBeUndefined();
    expect(decision?.table).toMatchObject({
      hitPolicy: 'COLLECT',
      aggregation: 'MAX',
      inputs: [{ id: 'a_in0', expression: 'n', inputVariable: 'cellInput' }],
      outputs: [{ id: 'a_out0', name: 'v' }],
      rules: [{ id: 'a_rule0', inputEntries: ['-'], outputEntries: ['1'] }],
    });
  });

  it('gives an entry per rule its hit policy keeps', () => {
    const dmn = parseDmn(
      model([
        table('a', {
          attributes: ' hitPolicy="RULE ORDER"',
          rules: [
            ['&lt; 10', '"small"'],
            ['&lt; 20', '"medium"'],
          ],
        }),
      ])
    );
    const result = dmn.evaluateDecision('a', { n: 5 });
    expect(result.resultList).toEqual([{ v: 'small' }, { v: 'medium' }]);
    expect(() => result.singleResult()).toThrow('entries, not one');
    expect(dmn.evaluateDecision('a', { n: 50 }).singleEntry()).toBeNull();
  });

  it("names an unnamed output '' in resultList, and null in typedResultList", () => {
    const dmn = parseDmn(model([table('a', { outputs: [null], rules: [['-', '1']] })]));
    const result = dmn.evaluateDecision('a', { n: 5 });
    expect(result.resultList).toEqual([{ '': 1 }]);
    expect([...(result.typedResultList[0]?.keys() ?? [])]).toEqual([null]);
    expect(result.singleEntry()).toBe(1);
  });

  it('fails the decision with UNIQUE and two matching rules', () => {
    const dmn = parseDmn(
      model([
        table('a', {
          rules: [
            ['-', '1'],
            ['-', '2'],
          ],
        }),
      ])
    );
    expect(() => dmn.evaluateDecision('a', { n: 5 })).toThrow(
      "Hit policy 'UNIQUE' only allows a single rule to match. Actually match rules: 'a_rule0, a_rule1'."
    );
  });

  it('records what feel-scala recorded, for the decision whose entry recorded it', () => {
    const dmn = parseDmn(model([table('a', { rules: [['&lt; 10', '1']] })]));
    const result = dmn.evaluateDecision('a');
    expect(result.resultList).toEqual([]);
    expect(result.failures[0]?.decision).toBe('a');
  });
});

it('passes on what it does not support, instead of failing the decision', () => {
  const evaluate = (spec: Spec) => parseDmn(model([spec])).evaluateDecision(spec.id);
  expect(() => evaluate({ id: 'a', text: '"NaN"', typeRef: 'double' })).toThrow(UnsupportedError);
  expect(() => evaluate({ id: 'a', text: 'function(x) external {}' })).toThrow(UnsupportedError);
});
