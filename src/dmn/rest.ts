// The engine behind the request and response of Operaton's REST API
// (`POST /engine-rest/decision-definition/key/{key}/evaluate`), so a caller can switch between
// evaluating on the server and here without changing anything else.
import { UnsupportedError } from '../feel/errors.ts';
import { fromJs, toJs } from '../feel/convert.ts';
import { Dec } from '../feel/decimal.ts';
import type { FeelLocalDateTime } from '../feel/temporal.ts';
import type { Val } from '../feel/values.ts';
import { fromRestDate, type JavaType, restDateString } from './java.ts';
import { fromJsonText } from './json.ts';
import { DecisionEvaluationError, DecisionNotFoundError } from './errors.ts';
import type { DmnModel } from './model.ts';

/** A variable as the REST API takes it. */
export interface RestVariable {
  readonly type?: string | null;
  readonly value?: unknown;
  readonly valueInfo?: unknown;
}

/** A value as the REST API answers it. */
export interface RestValue {
  readonly type: JavaType | null;
  readonly value: unknown;
  readonly valueInfo: Record<string, never> | null;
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

/**
 * Evaluates a decision as the REST call does: variables as the request's `variables`, the result
 * as the response body. Throws RestError where Operaton answers with an error status.
 */
export function evaluateRest(
  model: DmnModel,
  key: string,
  variables: Readonly<Record<string, RestVariable>> = {}
): Record<string, RestValue>[] {
  if (!model.decisions.has(key)) {
    throw new RestError(
      404,
      'InvalidRequestException',
      `No matching decision definition with key: ${key} and no tenant-id`
    );
  }
  const scope = new Map(Object.entries(variables).map(([name, v]) => [name, fromRest(name, v)]));
  try {
    const result = model.evaluateDecision(key, scope);
    // Operaton cannot write an output without a name as JSON: it answers 400, without a message.
    if (result.typedResultList.some((entry) => entry.has(null))) {
      throw new RestError(400, 'InvalidRequestException', '');
    }
    return result.typedResultList.map((entry) =>
      Object.fromEntries(
        [...entry].map(([name, { type, value }]) => [
          name,
          {
            type,
            value: type === 'Date' ? restDateString(value as FeelLocalDateTime) : toJs(value),
            valueInfo: type === null ? null : {},
          },
        ])
      )
    );
  } catch (error) {
    if (error instanceof DecisionEvaluationError || error instanceof DecisionNotFoundError) {
      throw new RestError(
        500,
        'RestException',
        `Cannot evaluate decision ${key}: ${error.message}`
      );
    }
    throw error;
  }
}

function fromRest(name: string, variable: RestVariable): Val {
  const { type, value } = variable;
  const invalid = (expected: string) =>
    new RestError(
      400,
      'InvalidRequestException',
      `Cannot evaluate decision: variable '${name}' of type ${type ?? 'null'} needs ${expected}`
    );
  // Operaton lowercases the first letter of a REST type name and looks it up by that name.
  const typeName = type ? type[0]?.toLowerCase() + type.slice(1) : null;
  if (value === null || value === undefined) {
    if (typeName === null || KNOWN_TYPES.has(typeName)) return null;
  }
  switch (typeName) {
    case null:
      return fromJs(value);
    case 'null':
      return null;
    case 'json':
      if (typeof value !== 'string') throw invalid('a JSON text as its value');
      try {
        return fromJsonText(value);
      } catch {
        throw invalid('a valid JSON text');
      }
    case 'string':
      if (typeof value !== 'string') throw invalid('a string');
      return value;
    case 'date': {
      const date = typeof value === 'string' ? fromRestDate(value) : undefined;
      if (!date) throw invalid("a date as yyyy-MM-dd'T'HH:mm:ss.SSSZ");
      return date;
    }
    case 'boolean':
      if (typeof value !== 'boolean') throw invalid('a boolean');
      return value;
    case 'short':
    case 'integer':
    case 'long':
    case 'double': {
      if (typeof value !== 'number' || !Number.isFinite(value)) throw invalid('a number');
      if (typeName === 'double') return Dec.fromDouble(value);
      if (!Number.isInteger(value)) throw invalid('a whole number');
      return new Dec(BigInt(value));
    }
    default:
      if (typeName && KNOWN_TYPES.has(typeName)) {
        throw new UnsupportedError(`Variables of type ${type ?? ''} are not supported`);
      }
      throw new RestError(400, 'InvalidRequestException', `Unsupported value type '${type ?? ''}'`);
  }
}

/** Operaton's value types, whether supported here or not. */
const KNOWN_TYPES = new Set([
  'null',
  'json',
  'string',
  'boolean',
  'short',
  'integer',
  'long',
  'double',
  'date',
  'bytes',
  'file',
  'object',
  'xml',
  'number',
]);
