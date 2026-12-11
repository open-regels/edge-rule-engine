import { describe, expect, it } from 'vitest';

import { DEFAULT_BASE_URL, engineConfig } from './config.ts';

describe('engineConfig', () => {
  it('defaults to the engine of compose.yaml, with the demo user', () => {
    expect(engineConfig({})).toEqual({ baseUrl: DEFAULT_BASE_URL, user: 'demo', password: 'demo' });
  });

  it.each(['http://localhost:8081/engine-rest/', 'http://127.0.0.1:8089/engine-rest'])(
    'accepts a local engine: %s',
    (url) => {
      expect(engineConfig({ OPERATON_BASE_URL: url }).baseUrl).toBe(url.replace(/\/+$/, ''));
    }
  );

  it.each([
    'https://operaton.open-regels.nl/engine-rest',
    'http://localhost.example.com/engine-rest',
    'http://10.0.0.5:8080/engine-rest',
  ])('refuses any other engine: %s', (url) => {
    expect(() => engineConfig({ OPERATON_BASE_URL: url })).toThrow(
      /only talks to an engine on localhost/
    );
  });
});
