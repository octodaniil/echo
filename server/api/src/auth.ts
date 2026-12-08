import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { banMessage, isBanned } from './moderation.ts';
import type { FastifyRequest } from 'fastify';
import { award } from './achievements.ts';
import { db, queries, transaction, type Invite, type User } from './db.ts';

export class HttpError extends Error {
  readonly statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

// No 0/O, 1/I/L to keep codes easy to read out loud.
const INVITE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function newInviteCode(): string {
  const bytes = randomBytes(10);
  const chars = [...bytes].map((b) => INVITE_ALPHABET[b % INVITE_ALPHABET.length]);
  return `${chars.slice(0, 5).join('')}-${chars.slice(5).join('')}`;
}

export function createInvite(opts: {
  admin?: boolean;
  maxUses?: number | null;
  expiresInHours?: number | null;
  createdBy?: string | null;
}): Invite {
  const code = newInviteCode();
  const now = Date.now();
  const expiresAt = opts.expiresInHours ? now + opts.expiresInHours * 3600_000 : null;
  queries.insertInvite.run(code, opts.admin ? 1 : 0, opts.maxUses ?? null, expiresAt, opts.createdBy ?? null, now);
  return queries.inviteByCode.get(code) as unknown as Invite;
}

/** Redeems an invite and creates a user. Returns the user and their (only ever shown once) token. */
export function redeemInvite(rawCode: string, nickname: string): { user: User; token: string } {
  const code = rawCode.trim().toUpperCase();
  const result = transaction(() => {
    const invite = queries.inviteByCode.get(code) as Invite | undefined;
    if (!invite) throw new HttpError(404, 'Инвайт не найден');
    if (invite.expires_at !== null && invite.expires_at < Date.now()) throw new HttpError(410, 'Инвайт истёк');
    if (invite.max_uses !== null && invite.uses >= invite.max_uses) throw new HttpError(410, 'Инвайт уже использован');
    if (queries.userByNickname.get(nickname)) throw new HttpError(409, 'Этот ник уже занят');

    const id = randomUUID();
    const token = randomBytes(32).toString('base64url');
    queries.insertUser.run(id, nickname, invite.grants_admin, hashToken(token), Date.now());
    queries.useInvite.run(code);
    const user = queries.userByNickname.get(nickname) as unknown as User;
    return { user, token };
  });
  if (result.user.is_admin) award(result.user.id, 'founder');
  return result;
}

// ---------- more devices for one account (phone, second PC) ----------

db.exec(`
  CREATE TABLE IF NOT EXISTS device_tokens (
    token_hash TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    label      TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );
`);
const deviceQ = {
  insert: db.prepare('INSERT INTO device_tokens (token_hash, user_id, label, created_at) VALUES (?, ?, ?, ?)'),
  userId: db.prepare('SELECT user_id FROM device_tokens WHERE token_hash = ?'),
  remove: db.prepare('DELETE FROM device_tokens WHERE token_hash = ?'),
};

/** One-time codes that sign another device into an account; they live 10 minutes. */
const linkCodes = new Map<string, { userId: string; expiresAt: number }>();
const LINK_TTL = 10 * 60_000;

export function createLinkCode(userId: string) {
  const now = Date.now();
  for (const [c, v] of linkCodes) if (v.expiresAt < now || v.userId === userId) linkCodes.delete(c);
  const code = newInviteCode().replace('-', '').slice(0, 8);
  const pretty = `${code.slice(0, 4)}-${code.slice(4)}`;
  linkCodes.set(pretty, { userId, expiresAt: now + LINK_TTL });
  return { code: pretty, expiresAt: now + LINK_TTL };
}

/** Redeems a link code: a new token for the same user (the other devices stay signed in). */
export function redeemLinkCode(rawCode: string, label: string): { user: User; token: string } {
  const code = rawCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const pretty = `${code.slice(0, 4)}-${code.slice(4)}`;
  const entry = linkCodes.get(pretty);
  if (!entry || entry.expiresAt < Date.now()) throw new HttpError(404, 'Код не найден или истёк — получи новый в настройках Echo на компьютере');
  linkCodes.delete(pretty);
  const user = queries.userById.get(entry.userId) as User | undefined;
  if (!user) throw new HttpError(404, 'Аккаунт не найден');
  const token = randomBytes(32).toString('base64url');
  deviceQ.insert.run(hashToken(token), user.id, label.slice(0, 60), Date.now());
  return { user, token };
}

/** Signs this device out (only its own device token; the main one stays). */
export function forgetDeviceToken(token: string) {
  deviceQ.remove.run(hashToken(token));
}

function userForToken(token: string): User | undefined {
  const hash = hashToken(token);
  const main = queries.userByTokenHash.get(hash) as User | undefined;
  if (main) return main;
  const dev = deviceQ.userId.get(hash) as { user_id: string } | undefined;
  return dev ? (queries.userById.get(dev.user_id) as User | undefined) : undefined;
}

declare module 'fastify' {
  interface FastifyRequest {
    user: User;
  }
}

const lastTouch = new Map<string, number>();

/** preHandler: requires `Authorization: Bearer <token>`. */
export async function requireUser(req: FastifyRequest): Promise<void> {
  const header = req.headers.authorization;
  const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
  if (!token) throw new HttpError(401, 'Нужна авторизация');
  const user = userForToken(token);
  if (!user) throw new HttpError(401, 'Сессия недействительна');
  if (isBanned(user)) throw new HttpError(403, banMessage(user));
  req.user = user;

  // Record activity at most once a minute.
  const now = Date.now();
  if ((lastTouch.get(user.id) ?? 0) < now - 60_000) {
    lastTouch.set(user.id, now);
    queries.touchUser.run(now, user.id);
  }
}

/** Admin or moderator. */
export async function requireStaff(req: FastifyRequest): Promise<void> {
  await requireUser(req);
  if (!req.user.is_admin && !req.user.is_moderator) throw new HttpError(403, 'Только для админа и модераторов');
}

export async function requireAdmin(req: FastifyRequest): Promise<void> {
  await requireUser(req);
  if (!req.user.is_admin) throw new HttpError(403, 'Только для админа');
}

export function publicUser(user: User) {
  return {
    id: user.id,
    nickname: user.nickname,
    isAdmin: Boolean(user.is_admin),
    isModerator: Boolean(user.is_moderator),
    avatar: user.avatar_version ?? null,
    banner: user.banner_version ?? null,
  };
}
