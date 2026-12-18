// Tests for check-supply-chain.mjs: path-qualified actions, and that importing it runs nothing.
// Copied from open-regels/ttl-editor (db87990), without the tests of the exceptions that are gone
// here. Self-contained: prints a PASS count, exits 1 on failure; `node --test` runs it as one file.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { repoOf } from './check-supply-chain.mjs';

let passed = 0;
const failures = [];
function check(label, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) passed += 1;
  else failures.push(`${label}\n    expected ${e}\n    actual   ${a}`);
}

check(
  'a uses: with a path belongs to owner/repo',
  repoOf('open-regels/linked-data-explorer/.github/actions/lde-stack'),
  'open-regels/linked-data-explorer'
);
check('a plain owner/repo is unchanged', repoOf('actions/checkout'), 'actions/checkout');

// Importing must not run the check: the import above printed nothing, and a
// child that only imports it exits 0 without the report.
const mod = fileURLToPath(new URL('./check-supply-chain.mjs', import.meta.url));
const child = spawnSync(
  process.execPath,
  [
    '--input-type=module',
    '-e',
    `await import(${JSON.stringify('file:///' + mod.replace(/\\/g, '/'))})`,
  ],
  { encoding: 'utf8' }
);
check(
  'importing the module runs nothing',
  { status: child.status, out: child.stdout + child.stderr },
  { status: 0, out: '' }
);

if (failures.length) {
  console.error(`${failures.length} FAILED, ${passed} passed:\n`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  process.exit(1);
}
console.log(`check-supply-chain.test: ${passed} PASS`);
