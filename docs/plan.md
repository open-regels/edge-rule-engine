# Plan: an Operaton-compatible DMN 1.3 engine that runs in the browser

Status: phases 0 to 7 done (milestone M1, the rest of FEEL, decision tables, browser
packaging, hardening); released as 0.1.0, and on npm from 0.2.0. Drafted 11 December 2026.

The goal is a DMN engine that evaluates a decision model client side — in the browser, in a
Web Worker or in Node — with the same results Operaton gives on the server. The first model it
must evaluate is
[`pa_prognose_2026.dmn`](https://github.com/open-regels/pa/blob/acc/dmn/pa_prognose_2026.dmn),
which the PA API evaluates on **Operaton 2.1.5**.

## 1. What the example model needs

The model has **no decision tables**: 18 decisions, each a FEEL literal expression that returns
a context, linked by `informationRequirement`, with `pa_prognose_2026` as the entry decision.
So the work is mostly a complete FEEL interpreter. The model uses:

- **Context literals whose entries refer to earlier entries**, then a path into them:
  `{ a: …, b: f(a) }.resultaat`. Some functions are defined in the context and call each other
  (`wint`, `rang`, `dubbel`).
- **Iteration:** `for … in … return`, ranges (`1..n`; the model guards `n = 0` because a FEEL
  range counts down), `some` / `every … satisfies`, and **`partial`** (`voorheffingen` reads
  earlier loop results through `partial[q]`).
- **Lists:** filters with `item` (`waarden[item.code = c]`), indexing (`(…)[1]`,
  `besluit[item]`), and projection over a list of contexts (`bronnen[…].box`).
- **Built-ins:** `list contains`, `count`, `sum`, `min`, `max`, `abs`, `not`,
  `round half up`, `sort(list, precedes)`, `concatenate`, `flatten`, `context put` (three
  arguments), `date(string)`, `date(y, m, d)` and the `.month` property.
- **Name resolution:** an input variable is called **`context`**, while FEEL also has the
  built-ins `context(…)` and `context put(…)`. The parser must tell `context.belastingjaar`
  from `context put(`.
- **Missing values everywhere:** `date(null, 1, 1)` must give `null`, not an error.
- **Money arithmetic** with `round half up(x, 2)`: decimals, never JavaScript floats.

## 2. Compatible means matching feel-scala, not only the spec

Operaton evaluates FEEL with Camunda's **feel-scala** and supports a defined subset of DMN. We
match that behaviour, including where it departs from the spec:

| Area           | Operaton's behaviour, and so ours                                                                                                                                                                                                                            |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Decision logic | Decision tables and literal expressions, plus `inputData` and the requirements between decisions. No BKMs, boxed contexts or invocations: rejected clearly, not half supported.                                                                              |
| Hit policies   | UNIQUE, FIRST, ANY, RULE ORDER, and COLLECT with SUM, MIN, MAX and COUNT. PRIORITY and OUTPUT ORDER are not supported, as in Operaton.                                                                                                                       |
| Numbers        | Java `BigDecimal` with 34 significant digits and half-even rounding; we use our own BigDecimal on `BigInt`, as the scale is visible (`string(1.50)` is `"1.50"`). Results leave the engine as JSON numbers, as in Operaton's REST responses (`4`, `2667.5`). |
| Failures       | feel-scala turns many failures into `null` with a warning; a misspelled function name silently gives `null`. We copy this and also return the warnings, which the server does not.                                                                           |
| Sorting        | `sort` with a precedes function behaves as Scala's stable `sortWith`; we reproduce its order.                                                                                                                                                                |
| Inputs         | DMN 1.1, 1.2 and 1.3 namespaces, the `camunda:` and `operaton:` extension namespaces, `typeRef` conversions (string, boolean, integer, long, double, date) and `camunda:inputVariable`. Script languages are rejected.                                       |

The arbiter of "compatible" is a running Operaton 2.1.5, not a reading of the spec (phase 1).

## 3. Approach: TypeScript, not WASM

A pure TypeScript library, shipped as ES modules:

- **Parser:** `@bpmn-io/lezer-feel`, the FEEL grammar Camunda and bpmn-io maintain for their
  editors. It already handles names with spaces whose meaning depends on context.
- **Interpreter:** our own. The syntax tree is compiled once into JavaScript closures, without
  `eval` or `new Function`, so it also runs under a strict Content Security Policy.
- **Supporting pieces:** our own decimal type (Java's `BigDecimal` on `BigInt`); our own date, time and duration types (zone
  ids through `Intl`); a pure-JS XML parser, because `DOMParser` is not available in Web Workers
  and the same code must run in Node tests, browsers and workers.

Rejected:

- **WASM build of the Java engine** (GraalVM Web Image, TeaVM): a bundle of megabytes,
  experimental toolchains, hard to debug in a browser. Speed is no concern; this model takes
  about a millisecond.
- **feel-scala through Scala.js:** it relies on Java reflection, `ServiceLoader` and
  `java.time`, and would need heavy patching.
- **Extending `feelin`:** it computes with JavaScript floats; adding decimals afterwards touches
  everything. It remains a useful reference.

API sketch:

```ts
const engine = createDmnEngine();
const drg = engine.parse(xml); // once; caches compiled FEEL
const r = drg.evaluateDecision('pa_prognose_2026', { persoon, bronnen, aanslag, context });
r.singleEntry();
r.resultList;
r.warnings; // mirrors Operaton's DmnDecisionResult, plus the warnings
// Drop-in for callers of the Operaton REST API:
evaluateRest(drg, key, { bronnen: { type: 'Json', value: '[…]' } });
// → [{ pa_prognose_2026: { type: null, value: {…}, valueInfo: null } }]
```

The REST-shaped adapter lets the PA API, or a front end, switch between evaluation on the
server and in the browser without changing anything else.

## 4. Phases

Each phase lands as its own feature branch and pull request, reviewed and tested by the owner
before it is merged.

0. **Project setup.** TypeScript, Vitest, ESLint, Prettier, husky with lint-staged, a build to
   ES modules with type declarations (`tsc` for now; bundling is decided in phase 6), and CI.
   The npm cooldown and install-script policy follow the `pa` repository.
1. **Reference recorder, before the engine.** A script that deploys a model to a _local_
   Operaton 2.1.5, evaluates it over REST and stores
   `{ dmn, key, variables, result | error, operatonVersion }` as a fixture. The test suite
   replays the fixtures without Operaton.
   - It refuses any host but localhost, the same safeguard as `pa/api/test/dmn/engine.js`.
   - A docker-compose file runs Operaton; the owner or CI starts it.
   - The first fixtures come from `pa`: the five `api/test/fixtures/uitkomst-*.json` results
     and the inputs of `api/test/dmn/*.test.js`.
2. **FEEL core.** Parser integration, values, null semantics, contexts and closures,
   `for` / `partial` / quantifiers, filters and paths, decimal arithmetic, and the built-ins of
   section 1. _Exit:_ every expression in the PA model evaluates.
3. **DMN layer for literal expressions.** XML loading, the decision graph (topological order,
   cycle detection, each decision evaluated once per run), Operaton's result shapes and the
   REST adapter. **Milestone M1:** `pa_prognose_2026` matches Operaton on every fixture.
4. **The rest of FEEL.** All DMN 1.3 built-ins plus feel-scala's extras (`context put`,
   `round half up`, `string join`, `get or else`, …), all temporal types, ranges, unary tests
   and the warnings. feel-scala's own test suite is ported (Apache-2.0, credited) as the
   reference for its behaviour. In three pull requests:
   - **4a** (done): the built-ins on numbers, strings, lists, contexts and booleans; numbers as
     Java's `BigDecimal` (scale, `toString`, `pow`); context order as Scala's maps give it;
     Java regular expressions; `assert` and Java exceptions failing the evaluation.
   - **4b** (done): times, date-times, durations and time zones, as feel-scala holds them in
     `java.time` types; their built-ins, arithmetic, comparison and properties; how Operaton
     passes them between decisions, converts them by `typeRef` (`date` included) and writes them
     in a REST response; REST `Date` inputs.
   - **4c** (done): ranges and the range built-ins, `in`, `between`, `instance of` and unary
     tests (`parseUnaryTests`); feel-scala's grammar where lezer-feel's is wider (escaped and
     reserved names, operator precedence); the port of feel-scala's test suite
     (`test/feel-scala`), all 1720 cases of which pass.
5. **Decision tables** (done). Operaton's hit policies and aggregations, unary-test input entries,
   `typeRef` conversions and `inputVariable`; fixtures recorded from Operaton, plus the relevant
   part of the DMN TCK. Done as Operaton's DecisionTableEvaluationHandler and hit policy handlers
   do it: inputs narrow the rules one by one, the outputs of every matching rule are evaluated
   before the hit policy picks, aggregations work on Java's Integer, Long and Double in turn, and
   a required table's result reaches the next decision as DefaultDmnDecisionContext passes it.
   `test/fixtures/models/dmn-tables.dmn` holds 65 tables recorded on Operaton with four sets of
   inputs; 15 models of the DMN TCK (`scripts/port-dmn-tck.mjs`) give 55 more cases, recorded on
   Operaton too, which showed that feel-scala reads no variable name with spaces.
6. **Browser packaging** (done). A size budget (under 100 kB gzipped), a Web Worker helper and a demo
   page: load a model and input JSON, see the result and the warnings. Done as:
   - `npm run size` (in CI and the pre-push hook): each entry point bundled with its
     dependencies, minified and gzipped. The engine is 61 kB of its 100 kB, two fifths of it the
     lezer parser; the worker's page-side client 0.8 kB of 5 kB.
   - `@open-regels/edge-rule-engine/worker` (`serveDmn`, in the worker) and
     `@open-regels/edge-rule-engine/worker-client` (`dmnWorker`, in the page): load, evaluate and evaluateRest by message, with the engine's
     error classes rebuilt on the page side.
   - `demo/`: a Vite page, built under a Content Security Policy without `'unsafe-eval'`.
7. **Hardening.** Differential testing (random PA inputs, recorded on Operaton, replayed here),
   a performance benchmark, documentation and the first release. In two pull requests:
   - **7a** (done):
     - `npm run fixtures:differential` draws seeded random PA inputs (`test/oracle/random-pa.ts`),
       evaluates all 18 decisions on Operaton and here, and saves any case that differs as a
       fixture. 3000 cases over three seeds agreed; changing `round half up` to round half down
       made 3 of 300 differ. Ten cases of seed 1 are kept as fixtures.
     - `npm run bench`: `pa_prognose_2026` parses in about 2 ms; its first evaluation, which
       compiles its FEEL, takes about 45 ms, and later ones about 1 ms (Node 24, Apple silicon).
     - `docs/api.md`, the API reference.
   - **7b** (done): version 0.1.0 through a release pull request (`CHANGELOG.md` and the version
     bump), then the tag `v0.1.0` and a GitHub release carrying the package as a tarball
     (`npm pack`, which builds it first). On npm from 0.2.0 (section 6).

## 5. Risks

- **feel-scala departing from the spec** (null handling, suppressed failures, comparing
  different types): the recorded fixtures settle each case.
- **Numbers at the boundary:** a JS number enters as the decimal of its shortest string form.
  Java's `Double.toString` agrees from JDK 19 on, but the Operaton 2.1.5 image runs Java 17,
  which prints more digits for a few rare doubles. Such a double passed between decisions (or
  read from a Json input) then enters FEEL as a slightly different decimal. Reproducing Java 17's
  algorithm is possible if a real model ever hits it; the differential tests of phase 7 would
  show it.
- **Version drift:** every fixture records the Operaton version; an upgrade means recording
  again and comparing.
- **Name ambiguity** (`context` the variable against `context put` the function, names with
  spaces): tested from the first parser commit.

## 6. Decisions

Decided on 11 December 2026:

1. **Licence and package name:** EUPL-1.2. The first release is a tag and a GitHub release. Decided on
   18 December 2026: from 0.2.0 the package is on npm as `@open-regels/edge-rule-engine`, staged by a
   promotion to `main` and approved there by an owner
   ([design](superpowers/specs/2026-12-18-supply-chain-ci-design.md)).
2. **Scope:** strictly Operaton's subset. BKMs, boxed contexts and imports stay refused.
3. **Number output:** JSON numbers, as Operaton's REST API gives them.
4. **Reference engine in CI:** none. Fixtures are recorded and checked by hand against a local
   Operaton (`compose.yaml`); CI replays them without it.
