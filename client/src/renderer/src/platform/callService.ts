/**
 * Android: keeps a call alive in the background (foreground service with an ongoing
 * notification, see android/.../CallService.java). No-op in the desktop app.
 */
import { registerPlugin } from '@capacitor/core';
import { isMobileApp } from './install';

interface EchoCallPlugin {
  start(options: { channel: string }): Promise<void>;
  stop(): Promise<void>;
  info(): Promise<{ sdk: number; model: string }>;
}

const EchoCall = isMobileApp ? registerPlugin<EchoCallPlugin>('EchoCall') : null;

export function callStarted(channel: string) {
  void EchoCall?.start({ channel }).catch((err: unknown) => console.warn('[call] background service', err));
}

export function callEnded() {
  void EchoCall?.stop().catch(() => {});
}

export const deviceInfo = () => EchoCall?.info().catch(() => null) ?? Promise.resolve(null);
