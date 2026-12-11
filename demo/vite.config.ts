// The demo page (docs/plan.md, phase 6). `npm run demo` serves it while developing;
// `npm run demo:build` writes it to demo/dist, which any static host can serve.
import { defineConfig, type Plugin } from 'vite';

/**
 * The built page runs under a Content Security Policy without 'unsafe-eval': it shows that the
 * engine compiles FEEL without generating JavaScript (docs/plan.md, section 3). The development
 * server needs more, so the policy is added to the build only.
 */
const contentSecurityPolicy: Plugin = {
  name: 'content-security-policy',
  apply: 'build',
  transformIndexHtml: () => [
    {
      tag: 'meta',
      attrs: {
        'http-equiv': 'Content-Security-Policy',
        content: [
          "default-src 'none'",
          "script-src 'self'",
          "worker-src 'self'",
          "style-src 'self'",
          "connect-src 'self'",
          "base-uri 'none'",
          "form-action 'none'",
        ].join('; '),
      },
      injectTo: 'head-prepend',
    },
  ],
};

export default defineConfig({
  root: import.meta.dirname,
  // Relative paths, so the build works from any folder of any host.
  base: './',
  plugins: [contentSecurityPolicy],
  worker: { format: 'es' },
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2022' },
});
