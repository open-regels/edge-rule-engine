# edge-rule-engine

An Operaton-compatible DMN 1.3 engine that evaluates decisions client side: in the browser, in
a Web Worker or in Node, with the results Operaton gives on the server.

**Status:** decisions with FEEL literal expressions and decision tables evaluate as Operaton
2.1.5 evaluates them, `pa_prognose_2026.dmn` included (milestone M1). Decision tables have
Operaton's hit policies (UNIQUE, FIRST, ANY, RULE ORDER, COLLECT and its SUM, MIN, MAX and COUNT;
PRIORITY and OUTPUT ORDER Operaton refuses to deploy), its `inputVariable` and its `typeRef`
conversions. FEEL is complete: every built-in of feel-scala, the FEEL engine of Operaton, its
dates, times, durations and time zones, ranges and unary tests. Each of the 1720 assertions
ported from feel-scala's own test suite gives feel-scala's answer, and each of the 55 decision
table cases ported from the DMN TCK gives Operaton's. It runs in a browser, a Web Worker or Node
in 61 kB (gzipped), with a worker helper and a demo page. Random inputs for the PA model,
evaluated on Operaton and here, agree on every decision (`npm run fixtures:differential`).
Released as 0.1.0 (see [`CHANGELOG.md`](CHANGELOG.md)). See [`docs/plan.md`](docs/plan.md) for the approach and the phases.

**Known differences from Operaton:**

- `exp` and `log`: Java's `Math.exp` and `Math.log` may differ from JavaScript's by one unit
  in the last of 17 digits (`exp(1)` is 2.7182818284590455 in Operaton, 2.718281828459045 here).
  Both are platform-dependent; every other arithmetic is decimal and exact to Operaton's digit.
- A regular expression (`matches`, `replace`, `split`, `extract`) using Java syntax that
  JavaScript does not have (possessive quantifiers, atomic groups, class intersections) is
  refused with an `UnsupportedError`, never evaluated differently. With the `i` flag, Java folds
  case for ASCII only and JavaScript for all of Unicode. A back reference to a group that took no
  part in the match fails in Java and matches the empty text in JavaScript.
- Time zones: the rules come from the platform (`Intl`), whose time-zone database may be older or
  newer than Operaton's (Java 17, tzdata 2026b); they agree on every date whose rules did not
  change in between. A time with a zone, `time("10:30:00@Europe/Paris")`, takes the zone's
  standard offset (Java's `getStandardOffset(now)`), read here as the smaller of its offsets in
  January and July: the same for every zone but those with "negative summer time".
- `now()` and `today()`, a REST `Date` input and `typeRef="date"` use the zone the engine runs in,
  where Operaton uses the server's: in a browser, that is the user's zone.

The first model it must evaluate is
[`pa_prognose_2026.dmn`](https://github.com/open-regels/pa/blob/acc/dmn/pa_prognose_2026.dmn)
from the Persoonlijke Assistent, which runs on Operaton 2.1.5 today.

## Install

```sh
npm install @open-regels/edge-rule-engine
```

On npm from version 0.2.0. Version 0.1.0 was a tarball with its GitHub release, under the name
`edge-rule-engine`.

## Use

The full reference is [`docs/api.md`](docs/api.md).

```ts
import { evaluateRest, parseDmn } from '@open-regels/edge-rule-engine';

const model = parseDmn(xml); // once
const result = model.evaluateDecision('pa_prognose_2026', { persoon, bronnen, aanslag, context });
result.singleEntry(); // the decision's value, as plain JavaScript
result.failures; // what FEEL recorded on the way, such as a missing variable, per decision

// The request and response of Operaton's REST API
// (POST /engine-rest/decision-definition/key/{key}/evaluate):
evaluateRest(model, 'pa_prognose_2026', { bronnen: { type: 'Json', value: '[…]' } });
// → [{ pa_prognose_2026: { type: null, value: {…}, valueInfo: null } }]
```

Between decisions a result passes as Operaton passes it, through Java: a whole number stays
exact, any other number becomes a double, and a context loses its functions. A decision table's
result has an entry per rule its hit policy keeps (`result.resultList`), each with the table's
outputs by name; a decision that requires it sees a single entry's outputs as variables, and
otherwise, or for a COLLECT or RULE ORDER table, each output as the list of its values.

FEEL on its own:

```ts
import { parseExpression, parseUnaryTests, toJs } from '@open-regels/edge-rule-engine';

const expression = parseExpression('x in [1..10]'); // once; a FeelSyntaxError if it is not FEEL
const evaluation = expression.evaluate({ x: 5 }); // { ok: true, value: true, failures: [] }

// Unary tests, as a decision table's input entry: the input is `?` (and `cellInput`)
parseUnaryTests('< 10, > 100').evaluate(150); // { ok: true, value: true, … }
```

In a Web Worker, so a large model never blocks the page. The worker module:

```ts
import { serveDmn } from '@open-regels/edge-rule-engine/worker';
serveDmn(self);
```

And the page, which loads only the 1 kB client, not the engine:

```ts
import { dmnWorker } from '@open-regels/edge-rule-engine/worker-client';

const engine = dmnWorker(
  new Worker(new URL('./dmn.worker.ts', import.meta.url), { type: 'module' })
);
const model = await engine.load(xml);
const { resultList, failures } = await engine.evaluate(model, 'pa_prognose_2026', variables);
await engine.evaluateRest(model, 'pa_prognose_2026', restVariables); // as evaluateRest
```

Errors arrive as the engine's own classes (`DmnModelError`, `DecisionEvaluationError`,
`RestError`, …). A result that structured cloning cannot carry (a FEEL function) is refused
with a `DataCloneError`.

The engine generates no JavaScript from FEEL (no `eval`, no `new Function`), so it runs under a
Content Security Policy without `'unsafe-eval'`.

## Demo

`demo/` is a page that loads a model (`pa_prognose_2026.dmn` by default, or a file of your own),
takes variables as plain JSON or as an Operaton REST request, and shows the result and the
warnings, all evaluated in a Web Worker in the page.

```sh
npm run demo          # the development server (Vite)
npm run demo:build    # the static page in demo/dist, under a strict Content Security Policy
npm run demo:preview  # serves demo/dist; open it over http, a module worker needs it
```

## Development

Use the Node version in `.nvmrc` (`nvm install`, then `nvm use`). The package itself runs on Node
22.12 and later, which CI tests as well.

```sh
npm ci              # install exactly what package-lock.json records
npm test            # unit tests (Vitest)
npm run test:coverage  # the same with branch coverage, against the floor per file
npm run test:scripts   # the tests of scripts/
npm run lint        # ESLint
npm run typecheck   # TypeScript, no emit
npm run build       # ES modules and type declarations in dist/
npm run check:package  # the packed tarball, installed in an empty project (build first)
npm run size        # each entry point bundled, minified and gzipped, against its budget
npm run demo:build  # the demo page, so it keeps building
npm run bench       # parsing and evaluating, cold and warm (reports only)
npm run deps:check  # read-only: does node_modules match the lockfile?
npm run sbom        # the runtime dependencies of this version, in docs/sbom/ (for a release)
```

The pre-push hook runs most of these, and CI runs all but the benchmark (see
[`SECURITY-PIPELINE.md`](SECURITY-PIPELINE.md)). npm resolves no version published less than 14 days ago,
and runs no dependency install script that `allowScripts` in `package.json` does not list (see
`.npmrc`).

## Fixtures from Operaton

The tests compare against answers recorded from a real Operaton 2.1.5. To record them again,
start the reference engine with `docker compose up -d` and run `npm run fixtures:record`, or
`npm run fixtures:check` to compare without writing; `npm run fixtures:differential` compares
random PA inputs. See [`test/fixtures/README.md`](test/fixtures/README.md).
