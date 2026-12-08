import Fastify from 'fastify';
import { startAchievementClock } from './achievements.ts';
import { HttpError } from './auth.ts';
import { startBackups } from './backup.ts';
import { config } from './config.ts';
import { applyVoicePermission, scheduleAllUnmutes, setMuteExpiryHandler } from './moderation.ts';
import { broadcastChannels, broadcastPresence, roomsOf, sendTo, startPresence } from './presence.ts';
import { registerRoutes } from './routes.ts';

const app = Fastify({
  logger: { level: process.env.LOG_LEVEL ?? 'info' },
  // We sit behind Caddy on the same host.
  trustProxy: '127.0.0.1',
  bodyLimit: 64 * 1024,
});

/**
 * The Android app (Capacitor) runs the UI in a WebView served from https://localhost, so
 * its API calls are cross-origin: allow exactly that origin. Headers go on the raw
 * response so they also reach the hijacked event stream (/api/events).
 */
const APP_ORIGINS = new Set(['https://localhost', 'http://localhost']);
app.addHook('onRequest', async (req, reply) => {
  const origin = req.headers.origin;
  if (!origin || !APP_ORIGINS.has(origin)) return;
  reply.raw.setHeader('Access-Control-Allow-Origin', origin);
  reply.raw.setHeader('Vary', 'Origin');
  if (req.method === 'OPTIONS') {
    reply.raw.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE');
    reply.raw.setHeader('Access-Control-Allow-Headers', req.headers['access-control-request-headers'] ?? 'authorization, content-type');
    reply.raw.setHeader('Access-Control-Max-Age', '86400');
    return reply.code(204).send();
  }
});

app.setErrorHandler((err, req, reply) => {
  if (err instanceof HttpError) return reply.code(err.statusCode).send({ error: err.message });
  const status = (err as { statusCode?: number }).statusCode;
  if (status && status < 500) return reply.code(status).send({ error: (err as Error).message });
  req.log.error({ err }, 'unhandled error');
  return reply.code(500).send({ error: 'Внутренняя ошибка сервера' });
});

await registerRoutes(app);
await app.listen({ host: config.host, port: config.port });
startPresence(app.log);
// Mutes with a time limit end by themselves (also after a restart).
setMuteExpiryHandler((userId) => {
  void applyVoicePermission(userId, roomsOf(userId), true);
  sendTo(userId, 'moderation', { action: 'unmute', by: null });
  broadcastChannels();
  broadcastPresence();
});
scheduleAllUnmutes();
startBackups(app.log);
startAchievementClock();

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    app.log.info(`${signal} received, shutting down`);
    void app.close().then(() => process.exit(0));
  });
}
