import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist', 'demo/dist', 'coverage'] },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    // The library itself: no Node or browser globals, so it runs in any JavaScript host.
    files: ['src/**/*.ts'],
    languageOptions: { globals: { ...globals.es2023 } },
    rules: {
      // Compiling FEEL must never produce JavaScript source: the engine has to run under a
      // strict Content Security Policy (docs/plan.md, section 3).
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
    },
  },
  {
    // The demo page and its worker run in a browser.
    files: ['demo/**/*.ts'],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    files: ['scripts/**/*.mjs', '*.config.{js,ts}', 'src/**/*.test.ts', 'test/**/*.ts'],
    languageOptions: { globals: { ...globals.node } },
  }
);
