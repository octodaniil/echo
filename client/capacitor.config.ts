import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'io.github.octodaniil.echo',
  appName: 'Echo',
  // Built by `npm run mobile:web` (vite.mobile.config.ts).
  webDir: 'out/mobile',
  plugins: {
    // Dark UI: light status-bar icons; the WebView is padded clear of the system bars.
    SystemBars: { insetsHandling: 'native', style: 'DARK' },
  },
  android: {
    // Voice keeps running when the app is in the background (a foreground service holds it).
    backgroundColor: '#05070b',
  },
};

export default config;
