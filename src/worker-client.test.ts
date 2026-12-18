// The client's side of the protocol, with a worker that answers what the test says. With the real
// worker: worker.test.ts.
import { describe, expect, it } from 'vitest';

import { DecisionEvaluationError, DecisionNotFoundError, RestError } from './dmn/errors.ts';
import { FeelSyntaxError, UnsupportedError } from './feel/errors.ts';
import { dmnWorker, type Endpoint } from './worker-client.ts';
import type { ErrorData, Request } from './worker-protocol.ts';
import { serveDmn } from './worker.ts';

type Listener = (event: never) => void;

function fakeEndpoint() {
  const listeners = new Map<string, Listener>();
  const sent: unknown[] = [];
  const endpoint = {
    addEventListener: (type: string, listener: Listener) => listeners.set(type, listener),
    postMessage: (message: unknown) => sent.push(message),
  } as unknown as Endpoint;
  const emit = (type: string, event: object) => listeners.get(type)?.(event as never);
  return { endpoint, sent, emit };
}

describe('dmnWorker', () => {
  const rejection = async (error: ErrorData) => {
    const { endpoint, sent, emit } = fakeEndpoint();
    const answer = dmnWorker(endpoint).load('<x/>');
    emit('message', { data: { id: (sent[0] as Request).id, ok: false, error } });
    return answer.then(
      () => expect.unreachable('the request was answered'),
      (reason: unknown) => reason
    );
  };

  it.each([
    [DecisionNotFoundError, { name: 'DecisionNotFoundError', message: 'm' }, {}],
    [UnsupportedError, { name: 'UnsupportedError', message: 'm' }, {}],
    [FeelSyntaxError, { name: 'FeelSyntaxError', message: 'm', position: 3 }, { position: 3 }],
    [FeelSyntaxError, { name: 'FeelSyntaxError', message: 'm' }, { position: 0 }],
    [RestError, { name: 'RestError', message: 'm' }, { status: 500, type: '' }],
    [
      DecisionEvaluationError,
      { name: 'DecisionEvaluationError', message: 'm' },
      { decision: '', failures: [] },
    ],
  ])('rejects with %o', async (type, data, fields) => {
    const error = await rejection(data);
    expect(error).toBeInstanceOf(type);
    expect(error).toMatchObject(fields);
  });

  it.each([
    [{ message: 'Script error' }, 'Script error'],
    [{}, 'The DMN worker failed'],
  ])('rejects everything that waits when the worker fails: %j', async (event, message) => {
    const { endpoint, emit } = fakeEndpoint();
    const engine = dmnWorker(endpoint);
    const answers = [engine.load('<a/>'), engine.load('<b/>')];
    emit('error', event);
    for (const answer of answers) await expect(answer).rejects.toThrow(message);
  });

  it('ignores an answer to a request it did not make', async () => {
    const { endpoint, sent, emit } = fakeEndpoint();
    const answer = dmnWorker(endpoint).unload({ model: 1 } as never);
    const { id } = sent[0] as Request;
    emit('message', { data: { id: id + 1, ok: true, value: 'another' } });
    emit('message', { data: { id, ok: true, value: true } });
    expect(await answer).toBe(true);
  });
});

describe('serveDmn', () => {
  it('answers with the text of something thrown that is no Error', () => {
    const { endpoint, sent, emit } = fakeEndpoint();
    serveDmn(endpoint);
    const data = {
      id: 1,
      get op(): string {
        throw 'a text';
      },
    };
    emit('message', { data });
    expect(sent).toEqual([{ id: 1, ok: false, error: { name: 'Error', message: 'a text' } }]);
  });
});
