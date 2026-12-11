// What an expression sees while it is evaluated: variables and functions, nested as feel-scala's
// EvalContext nests them (impl/interpreter/EvalContext.scala).
//
// feel-scala keeps functions apart from variables. A function that is the value of a context
// entry is added as a *function*: it can be invoked by name, but it is no variable and no entry
// of the resulting context. A function passed as an argument or iterated over stays a variable:
// it is a value, but cannot be invoked by name. Both are reproduced here.
import type { FeelFunction, Val } from './values.ts';

/** A failure feel-scala records but does not throw: the evaluation goes on, mostly with null. */
export interface Failure {
  type: FailureType;
  message: string;
}

/** feel-scala's EvaluationFailureType, as far as this engine records them. */
export type FailureType =
  | 'NO_VARIABLE_FOUND'
  | 'NO_CONTEXT_ENTRY_FOUND'
  | 'NO_PROPERTY_FOUND'
  | 'NO_FUNCTION_FOUND'
  | 'FUNCTION_INVOCATION_FAILURE'
  | 'INVALID_TYPE'
  | 'NOT_COMPARABLE'
  | 'ASSERT_FAILURE'
  | 'UNKNOWN';

/** The state of one evaluation, shared by every scope in it. */
export class EvalState {
  readonly failures: Failure[] = [];

  fail(type: FailureType, message: string): void {
    this.failures.push({ type, message });
  }
}

export type FunctionLookup = (name: string) => readonly FeelFunction[];

export class Scope {
  readonly state: EvalState;
  private readonly variables: ReadonlyMap<string, Val>;
  private readonly functions: ReadonlyMap<string, readonly FeelFunction[]>;
  private readonly parent: Scope | null;
  private readonly builtins: FunctionLookup;

  private constructor(
    state: EvalState,
    builtins: FunctionLookup,
    parent: Scope | null,
    variables: ReadonlyMap<string, Val>,
    functions: ReadonlyMap<string, readonly FeelFunction[]>
  ) {
    this.state = state;
    this.builtins = builtins;
    this.parent = parent;
    this.variables = variables;
    this.functions = functions;
  }

  /** The outermost scope of an evaluation: its input variables, and the built-in functions. */
  static root(state: EvalState, builtins: FunctionLookup, variables: ReadonlyMap<string, Val>) {
    return new Scope(state, builtins, null, variables, new Map());
  }

  /** The variable's value, or `undefined` when no scope has it (not the same as `null`). */
  variable(name: string): Val | undefined {
    if (this.variables.has(name)) return this.variables.get(name);
    return this.parent?.variable(name);
  }

  /** The functions with this name defined in the expression, the innermost scope's first. */
  functionsNamed(name: string): FeelFunction[] {
    return [...(this.functions.get(name) ?? []), ...(this.parent?.functionsNamed(name) ?? [])];
  }

  /** The built-in functions with this name: searched after the expression's own. */
  builtinsNamed(name: string): readonly FeelFunction[] {
    return this.builtins(name);
  }

  /** A nested scope with these variables. */
  withVariables(variables: ReadonlyMap<string, Val>): Scope {
    return new Scope(this.state, this.builtins, this, variables, new Map());
  }

  withVariable(name: string, value: Val): Scope {
    return this.withVariables(new Map([[name, value]]));
  }

  /** A nested scope with this function, as a context entry adds it. */
  withFunction(name: string, fn: FeelFunction): Scope {
    return new Scope(this.state, this.builtins, this, new Map(), new Map([[name, [fn]]]));
  }
}
