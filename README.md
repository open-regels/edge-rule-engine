# edge-rule-engine

An Operaton-compatible DMN 1.3 engine that evaluates decisions client side: in the browser, in
a Web Worker or in Node, with the results Operaton gives on the server.

**Status:** the reference fixtures are recorded; nothing is evaluated yet. See
[`docs/plan.md`](docs/plan.md) for the approach and the phases.

The first model it must evaluate is
[`pa_prognose_2026.dmn`](https://github.com/open-regels/pa/blob/acc/dmn/pa_prognose_2026.dmn)
from the Persoonlijke Assistent, which runs on Operaton 2.1.5 today.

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
