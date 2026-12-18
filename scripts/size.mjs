// The size budget (docs/plan.md, phase 6): what a browser downloads for each entry point, bundled
// with its dependencies, minified and gzipped. Fails when an entry point is over its budget.
//
//   npm run size
import { gzipSync } from 'node:zlib';

import { build } from 'vite';

const KB = 1024;
const ENTRIES = [
  { entry: 'src/index.ts', name: '@open-regels/edge-rule-engine', budget: 100 * KB },
  { entry: 'src/worker.ts', name: '@open-regels/edge-rule-engine/worker', budget: 100 * KB },
  // The page's side of the worker holds none of the engine.
  {
    entry: 'src/worker-client.ts',
    name: '@open-regels/edge-rule-engine/worker-client',
    budget: 5 * KB,
  },
];

const root = new URL('..', import.meta.url).pathname;
let over = false;
for (const { entry, name, budget } of ENTRIES) {
  const output = await build({
    root,
    configFile: false,
    logLevel: 'silent',
    build: {
      write: false,
      minify: true,
      lib: { entry, formats: ['es'], fileName: 'bundle' },
    },
  });
  const chunks = (Array.isArray(output) ? output : [output])
    .flatMap(({ output: files }) => files)
    .filter((file) => file.type === 'chunk');
  const minified = chunks.reduce((sum, { code }) => sum + Buffer.byteLength(code), 0);
  const gzipped = chunks.reduce((sum, { code }) => sum + gzipSync(code, { level: 9 }).length, 0);
  const fits = gzipped <= budget;
  over ||= !fits;
  console.log(
    `${fits ? '✓' : '✗'} ${name.padEnd(32)} ${kb(gzipped).padStart(8)} gzipped of ${kb(budget)}` +
      ` (${kb(minified)} minified)`
  );
}
if (over) {
  console.error('An entry point is over its size budget.');
  process.exit(1);
}

function kb(bytes) {
  return `${(bytes / KB).toFixed(1)} kB`;
}
