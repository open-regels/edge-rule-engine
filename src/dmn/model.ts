// A DMN model: its decisions, the requirements between them, and their evaluation as Operaton
// 2.1.5 evaluates them (DefaultDmnTransform, DefaultDmnDecisionContext,
// DecisionLiteralExpressionEvaluationHandler).
import { UnsupportedError } from '../feel/errors.ts';
import { fromJs, toJs } from '../feel/convert.ts';
import { FeelSyntaxError, parseExpression, type FeelExpression } from '../feel/index.ts';
import type { Failure } from '../feel/scope.ts';
import type { Val } from '../feel/values.ts';
import { checkTypeRef, type TypedValue, typed } from './java.ts';
import { parseXml, type XmlElement } from './xml.ts';

/** The DMN namespaces Operaton reads: 1.1 (and its alternative), 1.2, 1.3 (and its alternative), 1.4, 1.5. */
export const DMN_NAMESPACES: readonly string[] = [
  'http://www.omg.org/spec/DMN/20151101/dmn.xsd',
  'http://www.omg.org/spec/DMN/20151101/dmn11.xsd',
  'http://www.omg.org/spec/DMN/20180521/MODEL/',
  'https://www.omg.org/spec/DMN/20191111/MODEL/',
  'https://www.omg.org/spec/DMN/20191111/DMN13.xsd',
  'https://www.omg.org/spec/DMN/20211108/MODEL/',
  'https://www.omg.org/spec/DMN/20230324/MODEL/',
];

/** The names of FEEL as an expression language (ExpressionEvaluationHandler.isFeelExpressionLanguage). */
const FEEL_URIS = [
  'http://www.omg.org/spec/FEEL/20140401',
  'http://www.omg.org/spec/DMN/20180521/FEEL/',
  'https://www.omg.org/spec/DMN/20191111/FEEL/',
  'https://www.omg.org/spec/DMN/20211108/FEEL/',
  'https://www.omg.org/spec/DMN/20230324/FEEL/',
];
const isFeel = (language: string) =>
  FEEL_URIS.includes(language) || language.toLowerCase() === 'feel';

/** The kinds of decision logic DMN has; Operaton evaluates literal expressions and decision tables. */
const DECISION_LOGIC = new Set([
  'literalExpression',
  'decisionTable',
  'context',
  'invocation',
  'relation',
  'list',
  'functionDefinition',
  'conditional',
  'filter',
  'for',
  'every',
  'some',
]);

/** The model cannot be evaluated: it is not DMN, or breaks a rule Operaton enforces. */
export class DmnModelError extends Error {
  override readonly name = 'DmnModelError';
}

/** A decision failed: its expression failed as a whole, or its result has the wrong type. */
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

export interface DecisionFailures {
  /** The key of the decision whose evaluation recorded them. */
  readonly decision: string;
  readonly failures: readonly Failure[];
}

/**
 * The result of a decision, shaped as Operaton's DmnDecisionResult: a list of entries, each a map
 * from output name to value. A literal expression has one entry with one output: its variable.
 */
export class DecisionResult {
  /** The entries with their values as plain JavaScript (numbers as JSON numbers). */
  readonly resultList: readonly Readonly<Record<string, unknown>>[];
  /** The entries with their values as FEEL values and their Java types. */
  readonly typedResultList: readonly ReadonlyMap<string, TypedValue>[];
  /**
   * What feel-scala recorded without failing, per evaluated decision, required decisions first.
   * Operaton only logs these; here they explain a null.
   */
  readonly failures: readonly DecisionFailures[];

  constructor(entries: ReadonlyMap<string, TypedValue>[], failures: DecisionFailures[]) {
    this.typedResultList = entries;
    this.resultList = entries.map((entry) =>
      Object.fromEntries([...entry].map(([name, { value }]) => [name, toJs(value)]))
    );
    this.failures = failures;
  }

  /** The only entry, or null when there is none; throws when there are several. */
  singleResult(): Readonly<Record<string, unknown>> | null {
    if (this.resultList.length > 1) {
      throw new Error(`The decision result has ${this.resultList.length} entries, not one`);
    }
    return this.resultList[0] ?? null;
  }

  /** The value of the only output of the only entry, or null when there is none. */
  singleEntry(): unknown {
    const entry = this.singleResult();
    if (!entry) return null;
    const values = Object.values(entry);
    if (values.length > 1)
      throw new Error(`The decision result entry has ${values.length} outputs`);
    return values[0] ?? null;
  }
}

/** A decision of the model. */
export class Decision {
  /** The decision's id, which Operaton uses as its key. */
  readonly key: string;
  readonly name: string | undefined;
  /** The name of the decision's result, for its caller and for the decisions that require it. */
  readonly variable: string;
  readonly typeRef: string | undefined;
  /** The FEEL text of the literal expression. */
  readonly expression: string | undefined;
  /** The decisions this one requires, in the order the model lists them. */
  readonly requiredDecisions: readonly Decision[];
  #compiled: FeelExpression | undefined;

  /** @internal */
  constructor(
    fields: Omit<Decision, 'requiredDecisions' | 'compiled'>,
    requiredDecisions: Decision[]
  ) {
    this.key = fields.key;
    this.name = fields.name;
    this.variable = fields.variable;
    this.typeRef = fields.typeRef;
    this.expression = fields.expression;
    this.requiredDecisions = requiredDecisions;
  }

  /**
   * The compiled expression. Operaton parses an expression when it first evaluates it, so a
   * syntax error fails the decision, not the model; compiling once here keeps it that way.
   */
  compiled(): FeelExpression {
    if (this.expression === undefined) {
      throw new DecisionEvaluationError(
        this.key,
        `Decision '${this.key}' has no expression text`,
        []
      );
    }
    this.#compiled ??= parseExpression(this.expression);
    return this.#compiled;
  }
}

export type Variables = ReadonlyMap<string, unknown> | Readonly<Record<string, unknown>>;

/** A parsed DMN model: its decision requirements graph. */
export class DmnModel {
  /** The id of `definitions`, the key of the graph. */
  readonly key: string;
  readonly name: string | undefined;
  /** The decisions by key, in the order of the model. */
  readonly decisions: ReadonlyMap<string, Decision>;

  /** @internal */
  constructor(key: string, name: string | undefined, decisions: Map<string, Decision>) {
    this.key = key;
    this.name = name;
    this.decisions = decisions;
  }

  /**
   * Evaluates a decision and, first, every decision it requires, each once. Variables are FEEL
   * values or plain JavaScript values (`fromJs`); each required decision's result is added to
   * them under its variable name, replacing an input of that name, as in Operaton.
   */
  evaluateDecision(key: string, variables: Variables = {}): DecisionResult {
    const decision = this.decisions.get(key);
    if (!decision) {
      throw new DecisionNotFoundError(`No decision with key '${key}' in model '${this.key}'`);
    }
    const scope = new Map<string, Val>(
      [...(variables instanceof Map ? variables : Object.entries(variables))].map(
        ([name, value]: [string, unknown]) => [name, fromJs(value)]
      )
    );
    const failures: DecisionFailures[] = [];
    let result: TypedValue = { type: 'Null', value: null };
    for (const next of evaluationOrder(decision)) {
      result = evaluateLiteral(next, scope, failures);
      if (next !== decision) scope.set(next.variable, result.value);
    }
    return new DecisionResult([new Map([[decision.variable, result]])], failures);
  }
}

function evaluateLiteral(
  decision: Decision,
  scope: ReadonlyMap<string, Val>,
  failures: DecisionFailures[]
): TypedValue {
  let compiled: FeelExpression;
  try {
    compiled = decision.compiled();
  } catch (error) {
    // Operaton parses an expression when it evaluates it: a syntax error fails the decision.
    if (!(error instanceof FeelSyntaxError)) throw error;
    throw new DecisionEvaluationError(
      decision.key,
      `Failed to evaluate decision '${decision.key}': ${error.message}`,
      []
    );
  }
  const evaluation = compiled.evaluate(scope);
  if (evaluation.failures.length > 0) {
    failures.push({ decision: decision.key, failures: evaluation.failures });
  }
  if (!evaluation.ok) {
    throw new DecisionEvaluationError(
      decision.key,
      `Failed to evaluate decision '${decision.key}': ${evaluation.error}`,
      evaluation.failures
    );
  }
  try {
    return typed(decision.typeRef, evaluation.value);
  } catch (error) {
    if (error instanceof UnsupportedError) throw error;
    throw new DecisionEvaluationError(decision.key, (error as Error).message, evaluation.failures);
  }
}

/** Operaton's buildDecisionTree: depth first, required decisions before the decision, each once. */
function evaluationOrder(decision: Decision, order: Decision[] = []): Decision[] {
  if (order.includes(decision)) return order;
  for (const required of decision.requiredDecisions) evaluationOrder(required, order);
  order.push(decision);
  return order;
}

interface DecisionElement {
  key: string;
  name: string | undefined;
  variable: string;
  typeRef: string | undefined;
  expression: string | undefined;
  requires: string[];
}

/** Reads a DMN model. Throws DmnModelError, or UnsupportedError for DMN this engine cannot evaluate yet. */
export function parseDmn(xml: string): DmnModel {
  const definitions = parseXml(xml);
  const ns = definitions.ns;
  if (definitions.name !== 'definitions' || !DMN_NAMESPACES.includes(ns)) {
    throw new DmnModelError(
      `Not a DMN model: the root element is {${ns}}${definitions.name}, not a DMN definitions element`
    );
  }
  const key = definitions.attributes.get('id');
  if (!key) throw new DmnModelError('The definitions element has no id');
  const globalLanguage = definitions.attributes.get('expressionLanguage');
  const own = (element: XmlElement, name: string) =>
    element.children.filter((child) => child.ns === ns && child.name === name);

  const elements = new Map<string, DecisionElement>();
  for (const element of own(definitions, 'decision')) {
    const decision = readDecision(element, ns, globalLanguage, own);
    if (!decision) continue;
    if (elements.has(decision.key))
      throw new DmnModelError(`Two decisions with id '${decision.key}'`);
    elements.set(decision.key, decision);
  }

  const decisions = new Map<string, Decision>();
  const building = new Set<string>();
  const build = (id: string, requiredBy: string): Decision => {
    const done = decisions.get(id);
    if (done) return done;
    if (building.has(id)) {
      throw new DmnModelError(`Decision '${id}' requires itself through '${requiredBy}': a loop`);
    }
    const element = elements.get(id);
    if (!element) {
      throw new DmnModelError(
        `Decision '${requiredBy}' requires '${id}', which the model has no evaluable decision for`
      );
    }
    building.add(id);
    const required = element.requires.map((requiredId) => build(requiredId, id));
    building.delete(id);
    const decision = new Decision(element, required);
    decisions.set(id, decision);
    return decision;
  };
  for (const id of elements.keys()) build(id, id);
  // In the order of the model, not of the requirements.
  return new DmnModel(
    key,
    definitions.attributes.get('name'),
    new Map([...elements.keys()].map((id) => [id, decisions.get(id) as Decision]))
  );
}

function readDecision(
  element: XmlElement,
  ns: string,
  globalLanguage: string | undefined,
  own: (element: XmlElement, name: string) => XmlElement[]
): DecisionElement | undefined {
  const key = element.attributes.get('id');
  if (!key) throw new DmnModelError('A decision has no id');
  const logic = element.children.find((child) => child.ns === ns && DECISION_LOGIC.has(child.name));
  // Operaton skips a decision without decision logic: it is not deployed as a decision.
  if (!logic) return undefined;
  if (logic.name === 'decisionTable') {
    throw new UnsupportedError(`Decision '${key}' is a decision table: not supported yet`);
  }
  if (logic.name !== 'literalExpression') {
    throw new UnsupportedError(
      `Decision '${key}' is a ${logic.name}: Operaton evaluates only decision tables and literal expressions`
    );
  }
  if (own(element, 'knowledgeRequirement').length > 0) {
    throw new UnsupportedError(
      `Decision '${key}' requires a business knowledge model, which Operaton does not evaluate`
    );
  }
  const variable = own(element, 'variable')[0];
  const variableName = variable?.attributes.get('name');
  if (!variable || !variableName) {
    throw new DmnModelError(`Decision '${key}' has a literal expression but no variable name`);
  }
  const typeRef = variable.attributes.get('typeRef');
  checkTypeRef(typeRef);

  const language =
    logic.attributes.get('expressionLanguage') ??
    (globalLanguage && !isFeel(globalLanguage) ? globalLanguage : 'feel');
  if (!isFeel(language)) {
    throw new UnsupportedError(
      `Decision '${key}' is in expression language '${language}': only FEEL is supported`
    );
  }
  if (own(logic, 'importedValues').length > 0) {
    throw new UnsupportedError(`Decision '${key}' uses imported values: not supported`);
  }

  const requires: string[] = [];
  for (const requirement of own(element, 'informationRequirement')) {
    const href = own(requirement, 'requiredDecision')[0]?.attributes.get('href');
    if (href === undefined) continue;
    if (!href.startsWith('#')) {
      throw new UnsupportedError(
        `Decision '${key}' requires '${href}' from another model: imports are not supported`
      );
    }
    requires.push(href.slice(1));
  }
  return {
    key,
    name: element.attributes.get('name'),
    variable: variableName,
    typeRef,
    expression: own(logic, 'text')[0]?.text,
    requires,
  };
}
