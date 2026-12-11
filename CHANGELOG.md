# Changelog

All notable changes to this project are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). Before 1.0.0, a minor version may
change the API.

## [0.1.0] - 2026-12-11

The first release: an Operaton-compatible DMN engine that evaluates decisions client side, in a
browser, a Web Worker or Node, with the results Operaton 2.1.5 gives on the server.

### Added

- **DMN models:** `parseDmn` reads DMN 1.1 to 1.5 as Operaton does.
  - The decision graph is evaluated depth first, each decision once.
  - Models Operaton refuses to deploy are refused.
  - Each required decision's result passes to the next decision through Java, as in Operaton.
- **Literal expressions,** converted by their `typeRef` (`string`, `boolean`, `integer`, `long`,
  `double` and `date`) as Operaton's data type transformers convert them.
- **Decision tables:**
  - the hit policies UNIQUE, FIRST, ANY, RULE ORDER and COLLECT, with SUM, MIN, MAX and COUNT;
  - unary-test input entries, `inputVariable` and input and output `typeRef`s;
  - results passed to dependent decisions as `DefaultDmnDecisionContext` passes them.
- **`evaluateRest`:** the request and response of Operaton's REST evaluate call, errors and their
  HTTP status included.
- **FEEL** as feel-scala 1.21.1 evaluates it:
  - every built-in;
  - decimals as Java's `BigDecimal`;
  - dates, times, durations and time zones as `java.time` holds them;
  - ranges, unary tests, `instance of`;
  - the failures feel-scala records without failing, reported as `failures`;
  - feel-scala's grammar where it is narrower than the specification's.

  The API: `parseExpression` and `parseUnaryTests`.

- **In a Web Worker:** `edge-rule-engine/worker` (`serveDmn`) and
  `edge-rule-engine/worker-client` (`dmnWorker`). Errors arrive as the engine's own classes.
- **A demo page** (`demo/`), built under a Content Security Policy without `'unsafe-eval'`.
- **Sizes:** the engine is 61 kB gzipped and the worker's page-side client 0.8 kB, both checked
  against a budget (`npm run size`).
- **Testing against Operaton 2.1.5:**
  - 129 fixture files recorded on a real Operaton and replayed in CI, among them
    `pa_prognose_2026` and 55 test cases of the DMN TCK;
  - the 1720 cases of feel-scala's own test suite, ported;
  - differential testing with random inputs (`npm run fixtures:differential`);
  - a benchmark (`npm run bench`).
- **Documentation:** `README.md`, `docs/api.md` and `docs/plan.md`.

### Known differences from Operaton

They are listed in the README: Java's `exp` and `log` against JavaScript's, Java-only regular
expression syntax (refused), the platform's time-zone database, and the zone that `now()` and
`Date` values use.

[0.1.0]: https://github.com/open-regels/edge-rule-engine/releases/tag/v0.1.0
