/**
 * Runs first (see main.tsx). In the Electron app the preload script has already put
 * `window.echo` in place; in the Android app (Capacitor WebView) there is no preload, so
 * the browser implementation is installed and the page is marked as mobile.
 */
import type { EchoApi } from '../../../preload';
import { createWebApi } from './webApi';

export const isMobileApp = !('echo' in window);

if (isMobileApp) {
  window.echo = createWebApi() as unknown as EchoApi;
  document.documentElement.classList.add('mobile');
}
