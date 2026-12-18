import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    // The tests run in the time zone of the reference engine: Operaton's container runs in UTC,
    // and now() and today() answer in the zone of the platform (test/fixtures, feel-temporal).
    env: { TZ: 'UTC' },
    // `npm run test:coverage`; the floor per file is scripts/check-coverage.mjs.
    coverage: {
      provider: 'v8',
      // Named, so that a file no test imports is reported, and fails the check, instead of being left out.
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts'],
      reporter: ['text', 'json-summary'],
    },
  },
});
