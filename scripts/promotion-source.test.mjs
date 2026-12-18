import assert from 'node:assert/strict';
import { test } from 'node:test';

import { allowed } from './promotion-source.mjs';

const repo = 'open-regels/edge-rule-engine';
const pr = (other) => ({ base: 'main', head: 'acc', headRepo: repo, repo, ...other });

test('acc into main', () => assert.equal(allowed(pr({})), true));
test('a feature branch into main', () => assert.equal(allowed(pr({ head: 'fix/x' })), false));
test("a fork's acc into main", () => assert.equal(allowed(pr({ headRepo: 'x/y' })), false));
test('a deleted fork', () => assert.equal(allowed(pr({ headRepo: '' })), false));
test('anything into acc', () => assert.equal(allowed(pr({ base: 'acc', head: 'x' })), true));
