# API

edge-rule-engine evaluates DMN decisions and FEEL expressions as Operaton 2.1.5 and its FEEL
engine, feel-scala 1.21.1, evaluate them. It runs in a browser, a Web Worker or Node (22 or
later), has no dependencies on either environment, and never generates JavaScript from FEEL, so
it runs under a Content Security Policy without `'unsafe-eval'`.

Three entry points:

| Import                                        | What                                                       |
| --------------------------------------------- | ---------------------------------------------------------- |
| `@open-regels/edge-rule-engine`               | The engine: DMN models, the REST adapter, FEEL on its own. |
| `@open-regels/edge-rule-engine/worker`        | `serveDmn`: the engine inside a Web Worker.                |
| `@open-regels/edge-rule-engine/worker-client` | `dmnWorker`: the page's side of that worker (under 1 kB).  |

## DMN models

### `parseDmn(xml: string): DmnModel`

Reads a DMN model: DMN 1.1 to 1.5, as Operaton reads them. Parse once and evaluate many times.

It throws:

- `XmlError` when the text is not XML. A document type declaration is refused.
- `DmnModelError` when Operaton would refuse to deploy the model, for example:
  - a decision requires itself;
  - a requirement names a decision that is not in the model;
  - a decision table has a PRIORITY or OUTPUT ORDER hit policy;
  - a compound output has no name.
- `UnsupportedError` when the model needs something Operaton does not evaluate, such as a boxed
  context, an invocation, a business knowledge model, an import, or an expression language other
  than FEEL.

A FEEL syntax error does not fail the model. As in Operaton, it fails the decision that uses the
expression, when that decision is evaluated.

### `DmnModel`

- `key`: the id of `definitions`.
- `name`: the name of `definitions`, if it has one.
- `decisions: ReadonlyMap<string, Decision>`: the decisions, by key (their id), in the order of
  the model.
- `evaluateDecision(key, variables?): DecisionResult`
  - Evaluates the decision. Every decision it requires is evaluated first, each once,
    depth-first, as Operaton's `buildDecisionTree` does.
  - `variables` is a `Map` or a plain object of FEEL values or plain JavaScript values (see
    `fromJs`).
  - Each required decision's result is added to the variables as Operaton adds it:
    - a single entry as its outputs;
    - more entries as a list per output;
    - a COLLECT (without aggregation) or RULE ORDER table always as a list per output.

  It throws:
  - `DecisionNotFoundError` for an unknown key;
  - `DecisionEvaluationError` when a decision fails. In Operaton that is an HTTP 500:
    - an expression fails as a whole, such as a syntax error, a Java exception or `assert`;
    - a value does not fit its `typeRef`;
    - a UNIQUE table has two matching rules;
    - an aggregation cannot add its values.

### `Decision`

- `key` and `name`.
- For a literal expression: `variable`, `typeRef` and `expression`.
- For a decision table: `table`, a `DecisionTable` with:
  - `hitPolicy` and `aggregation`;
  - `inputs` (`expression`, `typeRef`, `inputVariable`);
  - `outputs` (`name`, `typeRef`);
  - `rules` (`inputEntries`, `outputEntries`).
- `requiredDecisions`: the decisions it requires, in the order of the model.

### `DecisionResult`

Shaped as Operaton's `DmnDecisionResult`: a list of entries, each a map from output name to
value.

- A literal expression gives one entry with one output, its variable.
- A decision table gives an entry per rule its hit policy keeps, or one entry for an
  aggregation.

Members:

- `resultList`: the entries with plain JavaScript values. These are the values Operaton's REST API
  answers:
  - numbers as JSON numbers;
  - dates and times as ISO text;
  - a days-and-time duration as seconds.
- `typedResultList`: the entries as `Map`s of `TypedValue`, which holds a FEEL value and its Java
  type (`'Integer'`, `'Double'`, `'String'`, `'Date'`, …, or `null` when untyped). A table output
  without a name has the name `null` here, and `''` in `resultList`.
- `singleResult()`: the only entry, or `null` when there is none. Throws when there are several.
- `singleEntry()`: the value of the only output of the only entry, or `null`.
- `failures`: per evaluated decision, what FEEL recorded without failing:
  - a missing variable or context entry;
  - a function called with the wrong arguments;
  - values that cannot be compared;
  - and the like.

  Each failure has a `type` (feel-scala's failure types: `NO_VARIABLE_FOUND`,
  `FUNCTION_INVOCATION_FAILURE`, …) and a `message`. Operaton only logs these. Here they explain
  a `null`.

### `evaluateRest(model, key, variables?): Record<string, RestValue>[]`

The request and the response of Operaton's
`POST /engine-rest/decision-definition/key/{key}/evaluate`.

- `variables` is the request's `variables` object, e.g.
  `{ x: { type: 'Integer', value: 1 }, j: { type: 'Json', value: '{"a":1}' } }`.
- The result is the response body, e.g.
  `[{ out: { type: 'String', value: 'a', valueInfo: {} } }]`.
- Where Operaton answers with an error status, it throws `RestError` with that status, type and
  message:
  - 404 for an unknown decision;
  - 500 for a failed one;
  - 400 for an invalid variable.

A caller can therefore switch between evaluating on the server and here without changing
anything else.

## In a Web Worker

The worker module:

```ts
import { serveDmn } from '@open-regels/edge-rule-engine/worker';
serveDmn(self);
```

The page:

```ts
import { dmnWorker } from '@open-regels/edge-rule-engine/worker-client';

const engine = dmnWorker(
  new Worker(new URL('./dmn.worker.ts', import.meta.url), { type: 'module' })
);
const model = await engine.load(xml); // ModelInfo: { model, key, name, decisions }
const { resultList, failures } = await engine.evaluate(model, 'decision', { x: 1 });
const response = await engine.evaluateRest(model, 'decision', { x: { type: 'Integer', value: 1 } });
await engine.unload(model);
```

How the client behaves:

- Each call is a promise. Calls may overlap, and each gets its own answer.
- Errors arrive as the engine's own classes, so `instanceof` works as in the page.
- A result that structured cloning cannot carry (a FEEL function) rejects with a
  `DataCloneError`.
- A worker that fails rejects every call that is waiting.
- `serveDmn` and `dmnWorker` also take a `MessagePort`, for example both ends of a
  `MessageChannel`.

## FEEL on its own

### `parseExpression(source): FeelExpression`

Compiles a FEEL expression, or throws `FeelSyntaxError`, which carries a `position`. The grammar
is feel-scala's, which is narrower than the DMN specification's in places. For example, a
variable name cannot contain spaces unless it is escaped with backticks.

`expression.evaluate(variables?)` returns an `Evaluation`:

- `{ ok: true, value, failures }`;
- or `{ ok: false, error, failures }` when the expression fails as a whole (in Operaton, the
  decision fails).

`value` is a FEEL value. `toJs` turns it into plain JavaScript.

### `parseUnaryTests(source): FeelUnaryTests`

Compiles unary tests, as in a decision table's input entry: `< 10`, `[1..5]`, `"a", "b"`,
`not(null)` or `-`.

- `tests.evaluate(input, variables?)` tests the input. The tests see it as `?` and as
  `cellInput`.
- `tests.evaluateIn(variables)` tests with these variables only, as a decision table does: the
  input is the variable that `inputVariableName` names.

The value is `true` when a test is met, `false` when none is, and `null` when a test cannot
decide.

### Values

`fromJs` and `toJs` convert between plain JavaScript and FEEL values.

**`fromJs`:**

- A whole number becomes an exact decimal. Any other number becomes the decimal of the nearest
  double, as Java's `Double.toString` writes it.
- An array becomes a list, and an object becomes a context.

**`toJs`** writes a value as Operaton's REST API does:

- a number as a JSON number;
- a date, time or date-time as ISO text;
- a years-and-months duration as `P1Y2M`;
- a days-and-time duration as seconds.

**FEEL value classes:**

- `Dec`: a decimal with Java `BigDecimal` semantics.
- `FeelDate`, `FeelTime`, `FeelLocalTime`, `FeelLocalDateTime` and `FeelDateTime`.
- `YearsMonthsDuration` and `DaysTimeDuration`.
- `FeelRange`, `FeelContext` and `FeelFunction`.

## Errors

| Class                     | When                                                                                                                                                                          |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `XmlError`                | The model is not XML.                                                                                                                                                         |
| `DmnModelError`           | Operaton would refuse to deploy the model.                                                                                                                                    |
| `UnsupportedError`        | DMN or FEEL that Operaton evaluates but this engine refuses rather than risk a different answer (see the README's known differences), or DMN that Operaton does not evaluate. |
| `DecisionNotFoundError`   | No decision with that key.                                                                                                                                                    |
| `DecisionEvaluationError` | A decision failed: `decision`, `message`, `failures`.                                                                                                                         |
| `RestError`               | `evaluateRest`: Operaton's error `status`, `type`, `message`.                                                                                                                 |
| `FeelSyntaxError`         | Not FEEL as feel-scala reads it: `position`.                                                                                                                                  |
| `NotImplementedError`     | Kept for compatibility; every feel-scala built-in is implemented, so it is no longer thrown.                                                                                  |

## Scope

The engine evaluates what Operaton evaluates, and nothing more:

- literal expressions;
- decision tables with UNIQUE, FIRST, ANY, RULE ORDER and COLLECT (with SUM, MIN, MAX and COUNT)
  hit policies;
- in FEEL only.

Boxed contexts, invocations, business knowledge models and imports are refused, as Operaton
does not evaluate them (docs/plan.md, section 6). The differences that remain are listed in
the README.
