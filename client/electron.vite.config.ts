import preact from '@preact/preset-vite';
import { defineConfig } from 'electron-vite';
import pkg from './package.json' with { type: 'json' };

export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    plugins: [preact()],
    define: { __APP_VERSION__: JSON.stringify(pkg.version) },
    build: {
      // Electron ships a current Chromium, no need to transpile down.
      target: 'esnext',
    },
  },
});
