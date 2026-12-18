/**
 * `@open-regels/edge-rule-engine/worker`: the engine inside a Web Worker, so parsing and evaluating
 * a model never blocks the page. The worker module is one line:
 *
 * ```ts
 * import { serveDmn } from '@open-regels/edge-rule-engine/worker';
 * serveDmn(self);
 * ```
 *
 * The page talks to it with `dmnWorker` from `@open-regels/edge-rule-engine/worker-client`.
 */
import { DecisionEvaluationError, RestError } from './dmn/errors.ts';
import { DmnModel, parseDmn } from './dmn/model.ts';
import { evaluateRest, type RestVariable } from './dmn/rest.ts';
import { FeelSyntaxError } from './feel/errors.ts';
import type {
  Endpoint,
  ErrorData,
  EvaluationResult,
  ModelInfo,
  Request,
  Response,
} from './worker-protocol.ts';

export type { Endpoint } from './worker-protocol.ts';

/** Answers the requests of `dmnWorker` arriving at `endpoint`: a worker's `self`, or a port. */
export function serveDmn(endpoint: Endpoint): void {
  const models = new Map<number, DmnModel>();
  let next = 1;

  const modelOf = (handle: number) => {
    const model = models.get(handle);
    if (!model) throw new Error(`No model ${handle} is loaded in the worker`);
    return model;
  };

  const handle = (request: Request): unknown => {
    switch (request.op) {
      case 'load': {
        const model = parseDmn(request.xml);
        const handle = next++;
        models.set(handle, model);
        const info: ModelInfo = {
          model: handle,
          key: model.key,
          name: model.name,
          decisions: [...model.decisions.values()].map(({ key, name }) => ({ key, name })),
        };
        return info;
      }
      case 'unload':
        return models.delete(request.model);
      case 'evaluate': {
        const result = modelOf(request.model).evaluateDecision(request.key, request.variables);
        const value: EvaluationResult = {
          resultList: result.resultList,
          failures: result.failures,
        };
        return value;
      }
      case 'evaluateRest':
        return evaluateRest(
          modelOf(request.model),
          request.key,
          request.variables as Record<string, RestVariable>
        );
    }
  };

  endpoint.addEventListener('message', ({ data }) => {
    const request = data as Request;
    let response: Response;
    try {
      response = { id: request.id, ok: true, value: handle(request) };
    } catch (error) {
      response = { id: request.id, ok: false, error: errorData(error) };
    }
    try {
      endpoint.postMessage(response);
    } catch (error) {
      // A value structured cloning refuses: a FEEL function in a result.
      endpoint.postMessage({ id: request.id, ok: false, error: errorData(error) });
    }
  });
  endpoint.start?.();
}

function errorData(error: unknown): ErrorData {
  if (!(error instanceof Error)) return { name: 'Error', message: String(error) };
  const { name, message } = error;
  if (error instanceof RestError) return { name, message, status: error.status, type: error.type };
  if (error instanceof DecisionEvaluationError) {
    return { name, message, decision: error.decision, failures: error.failures };
  }
  if (error instanceof FeelSyntaxError) return { name, message, position: error.position };
  return { name, message };
}
