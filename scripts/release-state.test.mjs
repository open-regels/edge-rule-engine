import assert from 'node:assert/strict';
import { test } from 'node:test';

import { releaseState } from './release-state.mjs';

const body = { versions: { '0.2.0': {} } };

test('published', () => assert.equal(releaseState(200, body, '0.2.0'), 'published'));
test('a new version', () => assert.equal(releaseState(200, body, '0.3.0'), 'unpublished'));
test('a new package', () => assert.equal(releaseState(404, null, '0.2.0'), 'unpublished'));
test('registry down', () => assert.throws(() => releaseState(503, null, '0.2.0'), /503/));
test('a body without versions', () => assert.throws(() => releaseState(200, {}, '0.2.0')));
test('a version named like a built-in property is not published', () =>
  assert.equal(releaseState(200, body, 'constructor'), 'unpublished'));
