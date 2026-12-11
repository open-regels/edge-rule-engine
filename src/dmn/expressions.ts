// The FEEL of one decision: compiled when first evaluated, as Operaton compiles it, and evaluated
// with Operaton's consequences: a failed expression or a refused type fails the decision.
import {
  type FeelExpression,
  FeelSyntaxError,
  type FeelUnaryTests,
  parseExpression,
  parseUnaryTests,
} from '../feel/index.ts';
import type { Failure } from '../feel/scope.ts';
import type { Val } from '../feel/values.ts';
import { DecisionEvaluationError } from './errors.ts';
import { TypeConversionError, type TypedValue, typed } from './java.ts';

/** A decision's expressions and unary tests by their text, each compiled once. */
export class CompiledFeel {
  readonly #expressions = new Map<string, FeelExpression>();
  readonly #unaryTests = new Map<string, FeelUnaryTests>();

  expression(text: string): FeelExpression {
    let compiled = this.#expressions.get(text);
    if (!compiled) {
      compiled = parseExpression(text);
      this.#expressions.set(text, compiled);
    }
    return compiled;
  }

  unaryTests(text: string): FeelUnaryTests {
    let compiled = this.#unaryTests.get(text);
    if (!compiled) {
      compiled = parseUnaryTests(text);
      this.#unaryTests.set(text, compiled);
    }
    return compiled;
  }
}

/** One evaluation of a decision: what feel-scala recorded, and errors as the decision's. */
export class DecisionEvaluation {
  readonly decision: string;
  readonly failures: Failure[] = [];
  readonly #feel: CompiledFeel;

  constructor(decision: string, feel: CompiledFeel) {
    this.decision = decision;
    this.#feel = feel;
  }

  /** The value of an expression; throws DecisionEvaluationError when it fails. */
  value(text: string, variables: ReadonlyMap<string, Val>): Val {
    const evaluation = this.#compile(() => this.#feel.expression(text)).evaluate(variables);
    this.failures.push(...evaluation.failures);
    if (!evaluation.ok)
      throw this.error(`Failed to evaluate decision '${this.decision}': ${evaluation.error}`);
    return evaluation.value;
  }

  /** Whether unary tests are met: true, not null or anything else. */
  met(text: string, variables: ReadonlyMap<string, Val>): boolean {
    const evaluation = this.#compile(() => this.#feel.unaryTests(text)).evaluateIn(variables);
    this.failures.push(...evaluation.failures);
    if (!evaluation.ok)
      throw this.error(`Failed to evaluate decision '${this.decision}': ${evaluation.error}`);
    return evaluation.value === true;
  }

  /** A value converted as a typeRef says (Operaton's DmnTypeDefinition). */
  typed(typeRef: string | undefined, value: Val): TypedValue {
    try {
      return typed(typeRef, value);
    } catch (error) {
      if (!(error instanceof TypeConversionError)) throw error;
      throw this.error(error.message);
    }
  }

  error(message: string): DecisionEvaluationError {
    return new DecisionEvaluationError(this.decision, message, [...this.failures]);
  }

  /** Operaton parses an expression when it evaluates it: a syntax error fails the decision. */
  #compile<T>(compile: () => T): T {
    try {
      return compile();
    } catch (error) {
      if (!(error instanceof FeelSyntaxError)) throw error;
      throw this.error(`Failed to evaluate decision '${this.decision}': ${error.message}`);
    }
  }
}
