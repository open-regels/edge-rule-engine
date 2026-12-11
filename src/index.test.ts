import { describe, expect, it } from 'vitest';
import { OPERATON_REFERENCE_VERSION } from './index.js';

describe('package entry', () => {
  it('names the Operaton release it reproduces', () => {
    expect(OPERATON_REFERENCE_VERSION).toBe('2.1.5');
  });
});
