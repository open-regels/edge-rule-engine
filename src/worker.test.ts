// The worker and its client, over a MessageChannel: the messages are structured-cloned as
// between a page and a Web Worker.
import { readFileSync } from 'node:fs';

import { afterEach, describe, expect, it } from 'vitest';

import { DecisionEvaluationError, DmnModelError, RestError } from './dmn/errors.ts';
import { XmlError } from './dmn/xml.ts';
import { dmnWorker, type Endpoint } from './worker-client.ts';
import { serveDmn } from './worker.ts';

const DMN13 = 'https://www.omg.org/spec/DMN/20191111/MODEL/';
const literal = (id: string, text: string) =>
  `<decision id="${id}"><variable name="${id}"/><literalExpression><text>${text}</text></literalExpression></decision>`;
const model = (...decisions: string[]) =>
  `<definitions xmlns="${DMN13}" id="m" name="M">${decisions.join('')}</definitions>`;

const channels: MessageChannel[] = [];
afterEach(() => {
  for (const { port1, port2 } of channels.splice(0)) {
    port1.close();
    port2.close();
  }
});

function connect() {
  const channel = new MessageChannel();
  channels.push(channel);
  serveDmn(channel.port1 as unknown as Endpoint);
  return dmnWorker(channel.port2 as unknown as Endpoint);
}

describe('dmnWorker and serveDmn', () => {
  it('loads a model and evaluates its decisions', async () => {
    const engine = connect();
    const info = await engine.load(model(literal('a', 'x * 2'), literal('b', 'missing')));
    expect(info).toMatchObject({
      key: 'm',
      name: 'M',
      decisions: [
        { key: 'a', name: undefined },
        { key: 'b', name: undefined },
      ],
    });
    expect(await engine.evaluate(info, 'a', { x: 21 })).toEqual({
      resultList: [{ a: 42 }],
      failures: [],
    });
    const { failures } = await engine.evaluate(info, 'b');
    expect(failures[0]).toMatchObject({ decision: 'b' });
  });

  it('answers as Operaton’s REST API', async () => {
    const engine = connect();
    const info = await engine.load(model(literal('a', 'x + 1')));
    expect(await engine.evaluateRest(info, 'a', { x: { type: 'Integer', value: 1 } })).toEqual([
      { a: { type: null, value: 2, valueInfo: null } },
    ]);
    await expect(engine.evaluateRest(info, 'nope')).rejects.toMatchObject({
      status: 404,
      type: 'InvalidRequestException',
    });
    await expect(engine.evaluateRest(info, 'nope')).rejects.toBeInstanceOf(RestError);
  });

  it('evaluates the PA model as in the page', async () => {
    const xml = readFileSync('test/fixtures/models/pa_prognose_2026.dmn', 'utf8');
    const fixture = JSON.parse(
      readFileSync('test/fixtures/cases/pa_prognose_2026/aok-alleenstaand.json', 'utf8')
    ) as { variables: Record<string, { type: 'Json'; value: unknown }>; expected: object };
    const variables = Object.fromEntries(
      Object.entries(fixture.variables).map(([name, { type, value }]) => [
        name,
        { type, value: JSON.stringify(value) },
      ])
    );
    const engine = connect();
    const info = await engine.load(xml);
    const answer = await engine.evaluateRest(info, 'pa_prognose_2026', variables);
    expect({ result: answer }).toEqual(
      (fixture.expected as Record<string, unknown>)['pa_prognose_2026']
    );
  });

  it('rejects with the class the engine threw', async () => {
    const engine = connect();
    await expect(engine.load('<definitions')).rejects.toBeInstanceOf(XmlError);
    await expect(engine.load('<definitions id="x"/>')).rejects.toBeInstanceOf(DmnModelError);
    const info = await engine.load(model(literal('bad', '1 +')));
    const failure = engine.evaluate(info, 'bad');
    await expect(failure).rejects.toBeInstanceOf(DecisionEvaluationError);
    await expect(failure).rejects.toMatchObject({ decision: 'bad' });
  });

  it('refuses a result structured cloning cannot carry', async () => {
    const engine = connect();
    const info = await engine.load(model(literal('f', 'function(x) x')));
    await expect(engine.evaluate(info, 'f')).rejects.toMatchObject({ name: 'DataCloneError' });
  });

  it('forgets an unloaded model', async () => {
    const engine = connect();
    const info = await engine.load(model(literal('a', '1')));
    expect(await engine.unload(info)).toBe(true);
    await expect(engine.evaluate(info, 'a')).rejects.toThrow('No model');
  });

  it('answers concurrent requests each with its own answer', async () => {
    const engine = connect();
    const info = await engine.load(model(literal('a', 'x * x')));
    const answers = await Promise.all(
      [1, 2, 3, 4, 5].map((x) => engine.evaluate(info, 'a', { x }))
    );
    expect(answers.map(({ resultList }) => resultList[0]?.['a'])).toEqual([1, 4, 9, 16, 25]);
  });
});
