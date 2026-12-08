import preact from '@preact/preset-vite';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import pkg from './package.json' with { type: 'json' };

/**
 * The renderer alone, for the Android app (Capacitor): same UI as the desktop app, with
 * `window.echo` implemented in the page (src/renderer/src/platform/webApi.ts).
 */
export default defineConfig({
  root: resolve(__dirname, 'src/renderer'),
  base: './',
  plugins: [preact()],
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  build: {
    outDir: resolve(__dirname, 'out/mobile'),
    emptyOutDir: true,
    // Android System WebView is a current Chromium too.
    target: 'es2022',
  },
});
