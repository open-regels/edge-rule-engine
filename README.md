# edge-rule-engine

An Operaton-compatible DMN 1.3 engine that evaluates decisions client side: in the browser, in
a Web Worker or in Node, with the results Operaton gives on the server.

**Status:** decisions with FEEL literal expressions evaluate as Operaton 2.1.5 evaluates them,
`pa_prognose_2026.dmn` included (milestone M1). Decision tables and the rest of FEEL's built-ins
follow. See [`docs/plan.md`](docs/plan.md) for the approach and the phases.

The first model it must evaluate is
[`pa_prognose_2026.dmn`](https://github.com/open-regels/pa/blob/acc/dmn/pa_prognose_2026.dmn)
from the Persoonlijke Assistent, which runs on Operaton 2.1.5 today.

## Use

```ts
import { evaluateRest, parseDmn } from 'edge-rule-engine';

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
exact, any other number becomes a double, and a context loses its functions.

## Development

Use the Node version in `.nvmrc` (`nvm install`, then `nvm use`).

```sh
npm ci              # install exactly what package-lock.json records
npm test            # unit tests (Vitest)
npm run lint        # ESLint
npm run typecheck   # TypeScript, no emit
npm run build       # ES modules and type declarations in dist/
npm run deps:check  # read-only: does node_modules match the lockfile?
```

The pre-push hook runs all of these. npm resolves no version published less than 14 days ago,
and runs no dependency install script that `allowScripts` in `package.json` does not list (see
`.npmrc`).

## Fixtures from Operaton

The tests compare against answers recorded from a real Operaton 2.1.5. To record them again,
start the reference engine with `docker compose up -d` and run `npm run fixtures:record`, or
`npm run fixtures:check` to compare without writing. See
[`test/fixtures/README.md`](test/fixtures/README.md).
