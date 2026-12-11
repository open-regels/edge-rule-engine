// Decision tables as Operaton 2.1.5 reads and evaluates them: DefaultDmnTransform with its
// DmnDecisionTable*TransformHandlers, DecisionTableEvaluationHandler, and the handlers of
// DefaultHitPolicyHandlerRegistry.
import { UnsupportedError } from '../feel/errors.ts';
import { Dec, isDec } from '../feel/decimal.ts';
import { sameValue, type Val } from '../feel/values.ts';
import { DmnModelError } from './errors.ts';
import type { DecisionEvaluation } from './expressions.ts';
import { javaString, javaTrim, parseJavaDouble, type TypedValue } from './java.ts';
import type { XmlElement } from './xml.ts';

/** The hit policies Operaton evaluates; PRIORITY and OUTPUT ORDER it refuses to deploy. */
export type HitPolicy = 'UNIQUE' | 'FIRST' | 'ANY' | 'RULE ORDER' | 'COLLECT';
/** The aggregations of a COLLECT table. */
export type Aggregator = 'SUM' | 'COUNT' | 'MIN' | 'MAX';

export interface TableInput {
  readonly id: string;
  readonly label: string | undefined;
  /** The FEEL text of the input expression; undefined when it has none, and the input is null. */
  readonly expression: string | undefined;
  readonly typeRef: string | undefined;
  /** The name the input entries know the input by: `camunda:inputVariable`, else `cellInput`. */
  readonly inputVariable: string;
}

export interface TableOutput {
  readonly id: string;
  readonly label: string | undefined;
  /** The name of the output in a result entry; null when a single output has none. */
  readonly name: string | null;
  readonly typeRef: string | undefined;
}

export interface TableRule {
  readonly id: string;
  /** Per input, the FEEL unary tests; undefined when the entry has no text. */
  readonly inputEntries: readonly (string | undefined)[];
  /** Per output, the FEEL expression; undefined when the entry has no text. */
  readonly outputEntries: readonly (string | undefined)[];
}

export interface DecisionTable {
  readonly hitPolicy: HitPolicy;
  readonly aggregation: Aggregator | undefined;
  readonly inputs: readonly TableInput[];
  readonly outputs: readonly TableOutput[];
  readonly rules: readonly TableRule[];
}

/**
 * An entry of a decision's result: its outputs by name. An unnamed output, which Operaton allows
 * when it is a table's only one, has the name null.
 */
export type ResultEntry = ReadonlyMap<string | null, TypedValue>;

const HIT_POLICIES = new Set([
  'UNIQUE',
  'FIRST',
  'PRIORITY',
  'ANY',
  'COLLECT',
  'RULE ORDER',
  'OUTPUT ORDER',
]);
const AGGREGATORS = new Set(['SUM', 'COUNT', 'MIN', 'MAX']);
const CAMUNDA_NS = 'http://camunda.org/schema/1.0/dmn';
const OPERATON_NS = 'http://operaton.org/schema/1.0/dmn';

export interface TableReader {
  /** The children of an element in the model's DMN namespace with this name. */
  own(element: XmlElement, name: string): XmlElement[];
  /** Throws UnsupportedError when the element's expression language is not FEEL. */
  requireFeel(element: XmlElement, what: string): void;
}

/** Reads a decision table, refusing what Operaton refuses to deploy. */
export function readTable(key: string, logic: XmlElement, reader: TableReader): DecisionTable {
  const { own } = reader;
  const tableId = logic.attributes.get('id') ?? 'null';
  const hitPolicy = logic.attributes.get('hitPolicy') ?? 'UNIQUE';
  const aggregation = logic.attributes.get('aggregation');
  if (!HIT_POLICIES.has(hitPolicy)) {
    throw new DmnModelError(`Decision '${key}' has an unknown hit policy '${hitPolicy}'`);
  }
  if (aggregation !== undefined && !AGGREGATORS.has(aggregation)) {
    throw new DmnModelError(`Decision '${key}' has an unknown aggregation '${aggregation}'`);
  }
  if (
    hitPolicy === 'PRIORITY' ||
    hitPolicy === 'OUTPUT ORDER' ||
    (aggregation !== undefined && hitPolicy !== 'COLLECT')
  ) {
    const policy = aggregation === undefined ? hitPolicy : `${hitPolicy} ${aggregation}`;
    throw new DmnModelError(
      `The hit policy '${policy}' of decision table '${tableId}' is not supported.`
    );
  }
  // getExpression: the text, when it is not empty.
  const textOf = (element: XmlElement | undefined) => {
    const text = element && own(element, 'text')[0]?.text;
    return text ? text : undefined;
  };
  const idOf = (element: XmlElement, what: string) => {
    const id = element.attributes.get('id');
    if (!id) throw new DmnModelError(`A decision table ${what} of decision '${key}' has no id`);
    return id;
  };

  const inputs = own(logic, 'input').map((input): TableInput => {
    const id = idOf(input, 'input');
    const expression = own(input, 'inputExpression')[0];
    if (expression) reader.requireFeel(expression, `has input '${id}'`);
    return {
      id,
      label: input.attributes.get('label'),
      expression: textOf(expression),
      typeRef: expression?.attributes.get('typeRef'),
      inputVariable:
        input.qualifiedAttributes.get(`{${OPERATON_NS}}inputVariable`) ??
        input.qualifiedAttributes.get(`{${CAMUNDA_NS}}inputVariable`) ??
        'cellInput',
    };
  });

  const outputElements = own(logic, 'output');
  const used = new Set<string | null>();
  const outputs = outputElements.map((output): TableOutput => {
    const id = idOf(output, 'output');
    const name = output.attributes.get('name') ?? null;
    if (outputElements.length > 1 && name === null) {
      throw new DmnModelError(
        `The decision table '${tableId}' has a compound output but output '${id}' does not have an output name.`
      );
    }
    if (used.has(name)) {
      throw new DmnModelError(
        `The decision table '${tableId}' has a compound output but name of output '${id}' is duplicate.`
      );
    }
    used.add(name);
    return {
      id,
      label: output.attributes.get('label'),
      name,
      typeRef: output.attributes.get('typeRef'),
    };
  });

  const rules = own(logic, 'rule').map((rule): TableRule => {
    const id = idOf(rule, 'rule');
    const inputEntries = own(rule, 'inputEntry');
    const outputEntries = own(rule, 'outputEntry');
    if (inputEntries.length !== inputs.length) {
      throw new DmnModelError(
        `The number of inputs '${inputs.length}' and input entries differ '${inputEntries.length}' for rule '${id}'.`
      );
    }
    if (outputEntries.length !== outputs.length) {
      throw new DmnModelError(
        `The number of outputs '${outputs.length}' and output entries differ '${outputEntries.length}' for rule '${id}'.`
      );
    }
    for (const entry of [...inputEntries, ...outputEntries]) {
      reader.requireFeel(entry, `has an entry of rule '${id}'`);
    }
    return {
      id,
      inputEntries: inputEntries.map(textOf),
      outputEntries: outputEntries.map(textOf),
    };
  });

  return {
    hitPolicy: hitPolicy as HitPolicy,
    aggregation: aggregation as Aggregator | undefined,
    inputs,
    outputs,
    rules,
  };
}

/** isNonEmptyExpression: text that is not blank. */
const nonBlank = (text: string | undefined): text is string =>
  text !== undefined && javaTrim(text) !== '';

interface MatchedRule {
  readonly rule: TableRule;
  readonly outputs: ResultEntry;
}

/** Evaluates a decision table: DecisionTableEvaluationHandler, then its hit policy. */
export function evaluateTable(
  table: DecisionTable,
  variables: ReadonlyMap<string, Val>,
  evaluation: DecisionEvaluation
): ResultEntry[] {
  // Each input in turn narrows the rules: an entry of a rule already left out is not evaluated.
  let rules = table.rules;
  table.inputs.forEach((input, index) => {
    const value =
      input.expression === undefined
        ? null
        : evaluation.typed(input.typeRef, evaluation.value(input.expression, variables)).value;
    // The input entries see the input under its name, and feel-scala reads that name from
    // `inputVariableName`; without an input expression, they see the variables alone.
    const local = new Map(variables);
    if (nonBlank(input.expression)) local.set(input.inputVariable, value);
    local.set('inputVariableName', input.inputVariable);
    rules = rules.filter((rule) => {
      const entry = rule.inputEntries[index];
      return !nonBlank(entry) || evaluation.met(entry, local);
    });
  });

  // The outputs of every matching rule, before the hit policy picks.
  const matched = rules.map((rule): MatchedRule => {
    const outputs = new Map<string | null, TypedValue>();
    table.outputs.forEach((output, index) => {
      const entry = rule.outputEntries[index];
      if (!nonBlank(entry)) return;
      outputs.set(
        output.name,
        evaluation.typed(output.typeRef, evaluation.value(entry, variables))
      );
    });
    return { rule, outputs };
  });

  const ids = (list: readonly MatchedRule[]) => list.map(({ rule }) => rule.id).join(', ');
  switch (table.hitPolicy) {
    case 'UNIQUE':
      if (matched.length > 1) {
        throw evaluation.error(
          `Hit policy 'UNIQUE' only allows a single rule to match. Actually match rules: '${ids(matched)}'.`
        );
      }
      return matched.map(({ outputs }) => outputs);
    case 'FIRST':
      return matched.slice(0, 1).map(({ outputs }) => outputs);
    case 'ANY': {
      const [first] = matched;
      if (!first) return [];
      if (!matched.every(({ outputs }) => sameOutputs(first.outputs, outputs))) {
        throw evaluation.error(
          `Hit policy 'ANY' only allows multiple matching rules with equal output. Matching rules: '${ids(matched)}'.`
        );
      }
      return [first.outputs];
    }
    case 'RULE ORDER':
      return matched.map(({ outputs }) => outputs);
    case 'COLLECT':
      return table.aggregation === undefined
        ? matched.map(({ outputs }) => outputs)
        : aggregate(table.aggregation, matched, evaluation);
  }
}

/** Whether a dependent decision sees each output as the list of its values. */
export function collectsLists(table: DecisionTable | undefined): boolean {
  return (
    table !== undefined &&
    (table.hitPolicy === 'RULE ORDER' ||
      (table.hitPolicy === 'COLLECT' && table.aggregation === undefined))
  );
}

/** Equal outputs, as Java's Map.equals compares them: the same names, types and values. */
function sameOutputs(a: ResultEntry, b: ResultEntry): boolean {
  if (a.size !== b.size) return false;
  for (const [name, x] of a) {
    const y = b.get(name);
    if (!y || x.type !== y.type || !sameValue(x.value, y.value)) return false;
  }
  return true;
}

/**
 * AbstractCollectNumberHitPolicyHandler: one entry, named after the first output given, with the
 * values aggregated as Integers, else as Longs, else as Doubles. Without a name or a value, an
 * entry per matching rule after all.
 */
function aggregate(
  aggregator: Aggregator,
  matched: readonly MatchedRule[],
  evaluation: DecisionEvaluation
): ResultEntry[] {
  let name: string | null = null;
  const values: TypedValue[] = [];
  for (const { outputs } of matched) {
    if (outputs.size > 1) {
      throw evaluation.error(
        `Unable to execute aggregation '${aggregator}' on compound decision output. Only one output entry allowed.`
      );
    }
    for (const [outputName, value] of outputs) {
      if (values.length === 0) name = outputName;
      values.push(value);
    }
  }
  const value =
    aggregator === 'COUNT'
      ? integer(values.length)
      : values.length === 0
        ? null
        : aggregateNumbers(aggregator, values, evaluation);
  if (name === null && value === null) return matched.map(({ outputs }) => outputs);
  return [new Map([[name, value ?? { type: 'Null', value: null }]])];
}

const integer = (n: number): TypedValue => ({ type: 'Integer', value: new Dec(BigInt(n)) });

function aggregateNumbers(
  aggregator: Exclude<Aggregator, 'COUNT'>,
  values: readonly TypedValue[],
  evaluation: DecisionEvaluation
): TypedValue {
  const ints = asNumbers<number>(values, 'Integer', () => undefined);
  if (ints) {
    const result =
      aggregator === 'SUM'
        ? ints.reduce((sum, n) => (sum + n) | 0, 0)
        : ints.reduce((a, b) => (aggregator === 'MIN' ? Math.min(a, b) : Math.max(a, b)));
    return integer(result);
  }
  const longs = asNumbers(values, 'Long', javaLong);
  if (longs) {
    const result =
      aggregator === 'SUM'
        ? longs.reduce((sum, n) => BigInt.asIntN(64, sum + n), 0n)
        : longs.reduce((a, b) => ((aggregator === 'MIN' ? a < b : a > b) ? a : b));
    return { type: 'Long', value: new Dec(result) };
  }
  const doubles = asNumbers(values, 'Double', javaDouble);
  if (doubles) {
    const result =
      aggregator === 'SUM'
        ? doubles.reduce((sum, d) => sum + d, 0)
        : doubles.reduce((a, b) => {
            const order = compareDoubles(a, b);
            return (aggregator === 'MIN' ? order <= 0 : order >= 0) ? a : b;
          });
    if (!Number.isFinite(result)) {
      throw new UnsupportedError(`An aggregation giving ${result} is not supported`);
    }
    return { type: 'Double', value: Dec.fromDouble(result) };
  }
  throw evaluation.error(
    `Unable to convert value '[${values.map(({ value }) => javaString(value)).join(', ')}]' to a support aggregatable type '[class java.lang.Integer, class java.lang.Long, class java.lang.Double]'.`
  );
}

/**
 * The values as one Java number type: each has that type, or is untyped and converts; undefined
 * when one does not. An untyped value from FEEL is a Long when it is whole, else a Double.
 */
function asNumbers<T extends number | bigint>(
  values: readonly TypedValue[],
  type: 'Integer' | 'Long' | 'Double',
  fromUntyped: (value: Val) => T | undefined
): T[] | undefined {
  const numbers: T[] = [];
  for (const { type: valueType, value } of values) {
    let n: T | undefined;
    if (valueType === type && isDec(value)) {
      n = (
        type === 'Long'
          ? value.toBigInt()
          : type === 'Integer'
            ? Number(value.toBigInt())
            : value.toNumber()
      ) as T;
    } else if (valueType === null) {
      n = fromUntyped(value);
    }
    if (n === undefined) return undefined;
    numbers.push(n);
  }
  return numbers;
}

const LONG = /^[+-]?\d+$/;

/** A Long, or `Long.valueOf(value.toString())`. */
function javaLong(value: Val): bigint | undefined {
  if (isDec(value)) return value.isValidLong() ? value.toBigInt() : undefined;
  const text = javaString(value);
  if (!LONG.test(text)) return undefined;
  const n = BigInt(text);
  return BigInt.asIntN(64, n) === n ? n : undefined;
}

/** A Double, or `Double.valueOf(value.toString())`. */
function javaDouble(value: Val): number | undefined {
  if (isDec(value)) return value.toNumber();
  return parseJavaDouble(javaString(value));
}

/** Double.compare: -0.0 below 0.0, NaN above everything. */
function compareDoubles(a: number, b: number): number {
  if (a < b) return -1;
  if (a > b) return 1;
  if (Number.isNaN(a) || Number.isNaN(b)) return Number.isNaN(a) ? (Number.isNaN(b) ? 0 : 1) : -1;
  return Object.is(a, b) ? 0 : Object.is(a, -0) ? -1 : 1;
}
