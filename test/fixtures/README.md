# Fixtures: what Operaton answers

The engine is compatible when it gives Operaton's answers, so the tests compare against answers
recorded from a real Operaton 2.1.5 (docs/plan.md, phase 1), not against values worked out by
hand.

- `models/`: the DMN models, each exactly as its source publishes it, or generated from a list
  of snippets.
- `snippets/<name>.json`: FEEL expressions, each with a note on what it shows.
- `cases/<model>/*.json`: one case per file: inputs, the decisions to evaluate, and what Operaton
  answered for each.

## Models

| File                   | Source                                                                                                                                                                                    | Licence  |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| `pa_prognose_2026.dmn` | [`open-regels/pa`](https://github.com/open-regels/pa) `dmn/pa_prognose_2026.dmn` at commit [`e911146`](https://github.com/open-regels/pa/commit/e9111460510ffad84c4702480f88ba82f0fe7580) | EUPL-1.2 |

And models of our own: `feel-core.dmn`, `feel-builtins.dmn`, `feel-temporal.dmn`, `feel-ranges.dmn`
and `feel-syntax.dmn`, generated
from the snippet files of the same names (below); `dmn-core.dmn`, written for the DMN layer: how
Operaton passes results between decisions, converts them by `typeRef` and reads each REST input
type; and `dmn-temporal.dmn`, the same for temporal values and a REST `Date` input (generated
once, then kept as it is). Each decision's `description` says
what it shows.

A model is never edited here. When the source changes, copy the new version, record the cases
again and review the diff.

## A case

```jsonc
{
  "description": "What the case shows, in one sentence.",
  "origin": "Where it comes from, e.g. the test of open-regels/pa it reproduces.",
  "model": "pa_prognose_2026.dmn",
  "decisions": ["pa_prognose_2026"], // or ["*"]: every decision of the model
  "variables": {
    // As Operaton's REST API takes them, except that a Json value is kept as JSON here;
    // the recorder sends it as JSON text.
    "persoon": { "type": "Json", "value": { "geboortedatum": "1958-05-12" } },
  },
  "expected": {
    // Written by the recorder, never by hand: per decision Operaton's REST answer as it came,
    // `{ "result": [...] }`, or `{ "error": { "status", "type", "message" } }`.
  },
  "recorded": { "operaton": "2.1.5", "on": "2026-12-11" },
}
```

Object keys in `expected` are sorted, so recording twice gives the same file; Operaton's objects
have no meaningful key order. The recorder refuses a number with more significant digits than a
JavaScript number holds, rather than round it silently.

## The PA cases

`cases/pa_prognose_2026/` holds the inputs of the DMN tests of `open-regels/pa`, built by pa's
own input builder (`api/test/dmn/invoer.js`) and changed as each of those tests changes them.
`origin` names the test. The six inputs of pa's stored traces and result fixtures, and Bram
before he adds his lijfrente, are evaluated for every decision of the model; the others for the
entry decision `pa_prognose_2026`. The data is pa's mock data; no real person's.

## Snippets

What one model happens to use leaves most of FEEL's behaviour untested: what `null` does to a
comparison, how a filter tells an index from a condition, how decimals round. A snippet file lists
expressions that each pin down one such rule, with a note on which:

```json
[{ "expression": "1 = \"1\"", "note": "different types cannot be compared: null" }]
```

`node test/oracle/snippet-model.ts feel-core` turns `snippets/feel-core.json` into
`models/feel-core.dmn`, one decision per expression (`s001`, `s002`, … in the order of the file),
and creates the case `cases/feel-core/all.json` that evaluates them all without inputs. Record it
like any case: `npm run fixtures:record -- feel-core/`. Add expressions only at the end, so the
recorded ids stay with their expressions. `test/feel-snippets.test.ts` compares every expression
with Operaton's answer. `feel-builtins`, `feel-temporal`, `feel-ranges` and `feel-syntax` work the
same way: for the built-ins and the numbers' scale; for temporal values; for ranges, `in`,
`between` and `instance of`; and for where feel-scala reads FEEL other than lezer-feel does
(escaped and reserved names, comments, precedence).

Unary tests on their own (`parseUnaryTests`) have no recorded answers yet: Operaton evaluates them
only in a decision table, which arrives in phase 5. Until then they are checked by `x in …`, which
Operaton evaluates the same way, and by the port of feel-scala's own tests (`test/feel-scala`).

The tests run in UTC (`vitest.config.ts`), the time zone of Operaton's container, as `now()`,
`today()` and `Date` values depend on it.

A recorded answer this engine does not reproduce on purpose is listed, with its reason and the
engine's own answer, in `test/oracle/known-differences.ts`; both replay tests check that answer.

`test/fixtures-replay.test.ts` evaluates every recorded case through the engine's REST adapter
and compares the whole response: `type`, `value` and `valueInfo`, or the error status.

An expression this engine does not support does not belong in a snippet file: the test would
fail on it.

## Recording

1. Start the reference engine: `docker compose up -d` (compose.yaml: Operaton 2.1.5 on
   `localhost:8089`). It takes about half a minute; `curl localhost:8089/engine-rest/version`
   answers when it is ready.
2. `npm run fixtures:record`: evaluates every case and writes `expected` where the answer
   changed. A filter records only the cases whose name contains it:
   `npm run fixtures:record -- dubbele`.
3. Review the diff.

`npm run fixtures:check` compares without writing, and fails on any difference: use it after an
Operaton upgrade (with `--any-version`), before recording again.

The recorder talks only to an engine on localhost (`OPERATON_BASE_URL`, default the one of
compose.yaml) and deploys each model as a copy whose decision ids end in `_ere_<model>`. So it can also
use a shared local engine without replacing a model deployed there under its own keys, and two
models with the same decision ids (the snippet models) do not replace each other. In an error
message it records, the decision definition ids (`key:version:uuid`, different on every engine,
or a bare uuid where that would pass 64 characters) are cut back to their key.
