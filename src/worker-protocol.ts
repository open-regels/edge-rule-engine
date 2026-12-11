// The messages between a page and a worker that evaluates DMN (worker.ts, worker-client.ts).
// Everything in them survives structured cloning: plain values, no class instances.
import type { Failure } from './feel/scope.ts';

/** A model loaded in the worker. */
export interface ModelInfo {
  /** The worker's handle on the model. */
  readonly model: number;
  /** The id of `definitions`. */
  readonly key: string;
  readonly name: string | undefined;
  /** The decisions, in the order of the model. */
  readonly decisions: readonly { readonly key: string; readonly name: string | undefined }[];
}

/** A decision's result as DecisionResult has it, in plain JavaScript. */
export interface EvaluationResult {
  readonly resultList: readonly Readonly<Record<string, unknown>>[];
  readonly failures: readonly {
    readonly decision: string;
    readonly failures: readonly Failure[];
  }[];
}

export type Request =
  | { readonly id: number; readonly op: 'load'; readonly xml: string }
  | { readonly id: number; readonly op: 'unload'; readonly model: number }
  | {
      readonly id: number;
      readonly op: 'evaluate' | 'evaluateRest';
      readonly model: number;
      readonly key: string;
      readonly variables: Readonly<Record<string, unknown>>;
    };

/** An error as plain data: its class by name, and the fields that class has. */
export interface ErrorData {
  readonly name: string;
  readonly message: string;
  readonly status?: number;
  readonly type?: string;
  readonly decision?: string;
  readonly position?: number;
  readonly failures?: readonly Failure[];
}

export type Response =
  | { readonly id: number; readonly ok: true; readonly value: unknown }
  | { readonly id: number; readonly ok: false; readonly error: ErrorData };

/** What both ends need of a Worker, a worker's global scope or a MessagePort. */
export interface Endpoint {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: { readonly data: unknown }) => void): void;
  /** A Worker's: its script failed, or a message could not be read. */
  addEventListener(
    type: 'error' | 'messageerror',
    listener: (event: { readonly message?: string }) => void
  ): void;
  /** A MessagePort's: it delivers no message before it is started. */
  start?(): void;
}
