// The errors of reading and evaluating a DMN model.
import type { Failure } from '../feel/scope.ts';

/** The model cannot be evaluated: it is not DMN, or breaks a rule Operaton enforces. */
export class DmnModelError extends Error {
  override readonly name = 'DmnModelError';
}

/** A decision failed: an expression failed as a whole, or a value has the wrong type. */
export class DecisionEvaluationError extends Error {
  override readonly name = 'DecisionEvaluationError';
  readonly decision: string;
  readonly failures: readonly Failure[];
  constructor(decision: string, message: string, failures: readonly Failure[]) {
    super(message);
    this.decision = decision;
    this.failures = failures;
  }
}

/** The model has no decision with this key (its id). */
export class DecisionNotFoundError extends Error {
  override readonly name = 'DecisionNotFoundError';
}

/** What Operaton answers with an HTTP error status, and the body it sends. */
export class RestError extends Error {
  override readonly name = 'RestError';
  readonly status: number;
  readonly type: string;
  constructor(status: number, type: string, message: string) {
    super(message);
    this.status = status;
    this.type = type;
  }
}
