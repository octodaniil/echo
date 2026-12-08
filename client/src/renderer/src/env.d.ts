import type { EchoApi } from '../../preload';

declare global {
  /** App version, injected at build time (package.json). */
  const __APP_VERSION__: string;
  interface Window {
    echo: EchoApi;
  }
}

export {};
