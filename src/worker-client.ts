/**
 * `@open-regels/edge-rule-engine/worker-client`: the page's side of a worker running `serveDmn`. It
 * holds none of the engine, so the page loads only this.
 *
 * ```ts
 * import { dmnWorker } from '@open-regels/edge-rule-engine/worker-client';
 *
 * const engine = dmnWorker(new Worker(new URL('./dmn.worker.ts', import.meta.url), { type: 'module' }));
 * const model = await engine.load(xml);
 * const { resultList, failures } = await engine.evaluate(model, 'pa_prognose_2026', variables);
 * ```
 *
 * Errors arrive as the classes the engine throws (DmnModelError, DecisionEvaluationError,
 * RestError, …), so `instanceof` works as with the engine in the page.
 */
import {
  DecisionEvaluationError,
  DecisionNotFoundError,
  DmnModelError,
  RestError,
} from './dmn/errors.ts';
import type { RestValue, RestVariable } from './dmn/rest.ts';
import { XmlError } from './dmn/xml.ts';
import { FeelSyntaxError, UnsupportedError } from './feel/errors.ts';
import type {
  Endpoint,
  ErrorData,
  EvaluationResult,
  ModelInfo,
  Request,
  Response,
} from './worker-protocol.ts';

export type { Endpoint, EvaluationResult, ModelInfo } from './worker-protocol.ts';

/** Distributes Omit over the members of a union, so each request keeps its own fields. */
type Without<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

export interface DmnWorker {
  /** Parses a model in the worker. Rejects with DmnModelError, XmlError or UnsupportedError. */
  load(xml: string): Promise<ModelInfo>;
  /** Forgets a model; true when it was loaded. */
  unload(model: ModelInfo): Promise<boolean>;
  /** `DmnModel.evaluateDecision`, with variables as plain JavaScript. */
  evaluate(
    model: ModelInfo,
    key: string,
    variables?: Readonly<Record<string, unknown>>
  ): Promise<EvaluationResult>;
  /** `evaluateRest`: the request and response of Operaton's REST API. */
  evaluateRest(
    model: ModelInfo,
    key: string,
    variables?: Readonly<Record<string, RestVariable>>
  ): Promise<Record<string, RestValue>[]>;
}

/** Talks to a worker (or a port) that runs `serveDmn`. */
export function dmnWorker(endpoint: Endpoint): DmnWorker {
  const pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();
  let next = 1;

  endpoint.addEventListener('message', ({ data }) => {
    const response = data as Response;
    const waiting = pending.get(response.id);
    if (!waiting) return;
    pending.delete(response.id);
    if (response.ok) waiting.resolve(response.value);
    else waiting.reject(toError(response.error));
  });
  // The worker failed: nothing that waits will get an answer.
  const failAll = (event: { readonly message?: string }) => {
    const error = new Error(event.message || 'The DMN worker failed');
    for (const { reject } of pending.values()) reject(error);
    pending.clear();
  };
  endpoint.addEventListener('error', failAll);
  endpoint.addEventListener('messageerror', failAll);
  endpoint.start?.();

  const send = <T>(request: Without<Request, 'id'>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const id = next++;
      pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
      endpoint.postMessage({ ...request, id });
    });

  return {
    load: (xml) => send({ op: 'load', xml }),
    unload: (model) => send({ op: 'unload', model: model.model }),
    evaluate: (model, key, variables = {}) =>
      send({ op: 'evaluate', model: model.model, key, variables }),
    evaluateRest: (model, key, variables = {}) =>
      send({ op: 'evaluateRest', model: model.model, key, variables }),
  };
}

/** The error the engine threw in the worker, as its own class where the page knows it. */
function toError(data: ErrorData): Error {
  const { name, message } = data;
  let error: Error;
  switch (name) {
    case 'RestError':
      error = new RestError(data.status ?? 500, data.type ?? '', message);
      break;
    case 'DecisionEvaluationError':
      error = new DecisionEvaluationError(data.decision ?? '', message, data.failures ?? []);
      break;
    case 'DecisionNotFoundError':
      error = new DecisionNotFoundError(message);
      break;
    case 'DmnModelError':
      error = new DmnModelError(message);
      break;
    case 'FeelSyntaxError':
      error = new FeelSyntaxError(message, data.position ?? 0);
      break;
    case 'UnsupportedError':
      error = new UnsupportedError(message);
      break;
    case 'XmlError':
      error = new XmlError(message);
      break;
    default:
      // TypeError and the like: an Error with their name.
      error = new Error(message);
      error.name = name;
  }
  return error;
}
