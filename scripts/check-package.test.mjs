import assert from 'node:assert/strict';
import { test } from 'node:test';

import { problems, runtimeVersions, unlocked, withoutSources } from './check-package.mjs';

const ok = [
  'package.json',
  'LICENSE',
  'README.md',
  'CHANGELOG.md',
  'dist/index.js',
  'dist/index.d.ts',
  'dist/worker.js',
  'dist/worker.d.ts',
  'dist/worker-client.js',
  'dist/worker-client.d.ts',
];

test('a complete tarball', () => assert.deepEqual(problems(ok), []));
test('no dist', () => assert.match(problems(ok.slice(0, 4)).join(), /dist\/index\.js/));
test('no types', () =>
  assert.match(problems(ok.filter((p) => p !== 'dist/worker.d.ts')).join(), /dist\/worker\.d\.ts/));
test('no licence', () =>
  assert.match(problems(ok.filter((p) => p !== 'LICENSE')).join(), /LICENSE/));
test('a test file', () => assert.match(problems([...ok, 'dist/x.test.js']).join(), /x\.test\.js/));
test('anything unexpected', () => assert.match(problems([...ok, '.env']).join(), /\.env/));

test('a source map carries its sources, which are not in the package', () => {
  const map = (content) => JSON.stringify({ sources: ['../src/x.ts'], ...content });
  assert.deepEqual(withoutSources({ 'dist/x.js.map': map({ sourcesContent: ['x'] }) }), []);
  for (const content of [{}, { sourcesContent: [] }, { sourcesContent: [null] }]) {
    assert.match(withoutSources({ 'dist/x.js.map': map(content) })[0], /dist\/x\.js\.map/);
  }
});

const lock = {
  packages: {
    '': { name: 'x' },
    'node_modules/a': { version: '1.0.0', integrity: 'sha512-a' },
    'node_modules/@s/b': { version: '2.0.0', integrity: 'sha512-b' },
    'node_modules/tool': { version: '3.0.0', integrity: 'sha512-t', dev: true },
  },
};

test('the runtime dependencies, at the versions of the lockfile', () =>
  assert.deepEqual(runtimeVersions(lock), { a: '1.0.0', '@s/b': '2.0.0' }));

test('an installed dependency must be the one in the lockfile', () => {
  const installed = (entry) => ({
    packages: { '': {}, 'node_modules/self': { version: '1.0.0' }, 'node_modules/a': entry },
  });
  const locked = lock.packages['node_modules/a'];
  assert.deepEqual(unlocked(installed(locked), lock, 'self'), []);
  assert.match(unlocked(installed({ ...locked, version: '1.0.1' }), lock, 'self')[0], /a@1\.0\.1/);
  assert.match(unlocked(installed({ ...locked, integrity: 'sha512-z' }), lock, 'self')[0], /a@/);
});
