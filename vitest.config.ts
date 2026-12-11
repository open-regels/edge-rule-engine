import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    // The tests run in the time zone of the reference engine: Operaton's container runs in UTC,
    // and now() and today() answer in the zone of the platform (test/fixtures, feel-temporal).
    env: { TZ: 'UTC' },
  },
});
