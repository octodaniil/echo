/**
 * `window.echo` for the Android app (Capacitor WebView), where there is no Electron main
 * process. The desktop main process is a thin layer over the server's HTTP API and its
 * event stream; here the same calls go straight from the page. Desktop-only features
 * (screen picker, tray, global hotkeys, game detection, auto-update) are inert.
 */
import type { Channel, Session, User } from '../../../shared/types';

type Listener = (payload: never) => void;

const SESSION_KEY = 'echo.session.v1';
const APP_VERSION = __APP_VERSION__;

interface Stored {
  serverUrl: string;
  user: User;
  token: string;
}

function normalizeServerUrl(input: string): string {
  let value = input.trim();
  if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
  return new URL(value).origin;
}

export function createWebApi() {
  let current: Stored | null = null;
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (raw) current = JSON.parse(raw) as Stored;
  } catch {
    current = null;
  }
  let channels: Channel[] = [];
  let presence: unknown[] = [];
  let online = false;
  let banned: string | null = null;
  let stopEvents: (() => void) | null = null;
  const listeners = new Map<string, Set<Listener>>();

  const emit = (name: string, payload?: unknown) => {
    for (const fn of listeners.get(name) ?? []) (fn as (p: unknown) => void)(payload);
  };
  const on =
    <T,>(name: string) =>
    (cb: (payload: T) => void) => {
      let set = listeners.get(name);
      if (!set) listeners.set(name, (set = new Set()));
      set.add(cb as Listener);
      return () => set!.delete(cb as Listener);
    };

  async function request<T>(
    path: string,
    opts: { method?: string; body?: unknown; raw?: { data: Uint8Array; type: string }; headers?: Record<string, string>; serverUrl?: string; token?: string | null } = {},
  ): Promise<T> {
    const serverUrl = opts.serverUrl ?? current?.serverUrl;
    if (!serverUrl) throw new Error('Не выполнен вход');
    const headers: Record<string, string> = { ...opts.headers };
    const token = opts.token === undefined ? current?.token : opts.token;
    if (token) headers.authorization = `Bearer ${token}`;
    let body: BodyInit | undefined;
    if (opts.raw) {
      headers['content-type'] = opts.raw.type;
      body = new Blob([opts.raw.data as BlobPart], { type: opts.raw.type });
    } else if (opts.body !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(opts.body);
    }
    let res: Response;
    try {
      res = await fetch(serverUrl + path, {
        method: opts.method ?? 'GET',
        headers,
        body,
        signal: AbortSignal.timeout(opts.raw ? 60_000 : 10_000),
      });
    } catch {
      throw new Error('Сервер недоступен');
    }
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      // not JSON (proxy error page)
    }
    if (!res.ok) {
      if (res.status === 401 && current) void endSession('invalid');
      throw new Error((data as { error?: string } | null)?.error ?? `Ошибка сервера (${res.status})`);
    }
    return data as T;
  }
  const authed = request;

  function save() {
    try {
      if (current) localStorage.setItem(SESSION_KEY, JSON.stringify(current));
      else localStorage.removeItem(SESSION_KEY);
    } catch {
      // storage unavailable: the session lives until the app closes
    }
  }

  async function endSession(reason: 'logout' | 'kicked' | 'invalid') {
    stopEvents?.();
    stopEvents = null;
    current = null;
    channels = [];
    presence = [];
    online = false;
    save();
    emit('session-ended', reason);
  }

  /** Server-Sent Events over fetch (EventSource can't send the token header). */
  function startEvents() {
    const s = current;
    if (!s) return;
    stopEvents?.();
    const controller = new AbortController();
    let stopped = false;
    stopEvents = () => {
      stopped = true;
      controller.abort();
    };
    const setOnline = (v: boolean) => {
      if (online === v) return;
      online = v;
      emit('server-status', v);
    };
    void (async () => {
      let backoff = 1000;
      while (!stopped) {
        try {
          const res = await fetch(`${s.serverUrl}/api/events`, {
            headers: { authorization: `Bearer ${s.token}`, accept: 'text/event-stream' },
            signal: controller.signal,
          });
          if (res.status === 401) {
            void endSession('invalid');
            return;
          }
          if (res.status === 403) {
            const b = (await res.json().catch(() => ({}))) as { error?: string };
            banned = b.error ?? 'Ты заблокирован на сервере';
            emit('banned', banned);
            await new Promise((r) => setTimeout(r, 30_000));
            continue;
          }
          if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
          if (banned) {
            banned = null;
            emit('banned', null);
          }
          setOnline(true);
          backoff = 1000;
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            let idx: number;
            while ((idx = buffer.indexOf('\n\n')) !== -1) {
              const block = buffer.slice(0, idx);
              buffer = buffer.slice(idx + 2);
              let event = 'message';
              let data = '';
              for (const line of block.split('\n')) {
                if (line.startsWith('event: ')) event = line.slice(7);
                else if (line.startsWith('data: ')) data += line.slice(6);
              }
              if (!data) continue;
              const p = JSON.parse(data) as never;
              if (event === 'channels') {
                channels = p;
                emit('channels', p);
              } else if (event === 'presence') {
                presence = p;
                emit('presence', p);
              } else if (event === 'move') emit('move', p);
              else if (event === 'achievement') emit('achievement', p);
              else if (event === 'moderation') emit('moderation', p);
              else if (event === 'weekly') emit('weekly', p);
              else if (event === 'fun') emit('fun', p);
              else if (event === 'afk') emit('afk', (p as { on: boolean }).on);
              else if (event === 'chat') emit('chat', p);
              else if (event === 'typing') emit('chat-typing', p);
              else if (event === 'banned') {
                banned = (p as { message: string }).message;
                emit('banned', banned);
              } else if (event === 'kicked') {
                void endSession('kicked');
                return;
              }
            }
          }
        } catch {
          // network error / aborted
        }
        if (stopped) return;
        setOnline(false);
        await new Promise((r) => setTimeout(r, backoff));
        backoff = Math.min(backoff * 2, 15_000);
      }
    })();
  }

  const updateUser = (user: User): Session => {
    if (!current) throw new Error('Не выполнен вход');
    current = { ...current, user };
    save();
    return { serverUrl: current.serverUrl, user };
  };
  const conv = (c: string) => encodeURIComponent(c);
  const noop = async () => {};

  if (current) startEvents();

  // Same shape as the Electron preload (src/preload/index.ts).
  return {
    getSession: async (): Promise<Session | null> => (current ? { serverUrl: current.serverUrl, user: current.user } : null),
    join: async (args: { serverUrl: string; invite: string; nickname: string }): Promise<Session> => {
      let serverUrl: string;
      try {
        serverUrl = normalizeServerUrl(args.serverUrl);
      } catch {
        throw new Error('Некорректный адрес сервера');
      }
      const { token, user } = await request<{ token: string; user: User }>('/api/auth/join', {
        method: 'POST',
        body: { invite: args.invite, nickname: args.nickname },
        serverUrl,
        token: null,
      });
      current = { serverUrl, user, token };
      save();
      startEvents();
      return { serverUrl, user };
    },
    logout: async () => {
      await request('/api/me/forget-device', { method: 'POST', body: {} }).catch(() => {});
      await endSession('logout');
    },
    linkDevice: async (args: { serverUrl: string; code: string }): Promise<Session> => {
      let serverUrl: string;
      try {
        serverUrl = normalizeServerUrl(args.serverUrl);
      } catch {
        throw new Error('Некорректный адрес сервера');
      }
      const { token, user } = await request<{ token: string; user: User }>('/api/auth/link', {
        method: 'POST',
        body: { code: args.code, device: 'Echo для Android' },
        serverUrl,
        token: null,
      });
      current = { serverUrl, user, token };
      save();
      startEvents();
      return { serverUrl, user };
    },
    getLinkCode: () => authed<{ code: string; expiresAt: number }>('/api/me/link-code', { method: 'POST', body: {} }),

    retryConnection: async () => startEvents(),
    getChannels: async () => ({ channels, online }),
    connect: (channelId: number) => authed(`/api/channels/${channelId}/connect`, { method: 'POST', body: {} }),
    createChannel: (name: string) => authed('/api/channels', { method: 'POST', body: { name } }),
    renameChannel: (id: number, name: string) => authed(`/api/channels/${id}`, { method: 'PATCH', body: { name } }),
    deleteChannel: (id: number) => authed(`/api/channels/${id}`, { method: 'DELETE' }),
    createInvite: async () => {
      const { invite } = await authed<{ invite: { code: string } }>('/api/invites', { method: 'POST', body: { expiresInHours: 72 } });
      await navigator.clipboard?.writeText(invite.code).catch(() => {});
      return invite;
    },

    updateProfile: async (patch: { nickname: string }) => updateUser((await authed<{ user: User }>('/api/me', { method: 'PATCH', body: patch })).user),
    setAvatar: async (data: Uint8Array, type = 'image/webp') =>
      updateUser((await authed<{ user: User }>('/api/me/avatar', { method: 'PUT', raw: { data, type: type === 'image/gif' ? 'image/gif' : 'image/webp' } })).user),
    removeAvatar: async () => updateUser((await authed<{ user: User }>('/api/me/avatar', { method: 'DELETE' })).user),
    setBanner: async (data: Uint8Array, type: string) => updateUser((await authed<{ user: User }>('/api/me/banner', { method: 'PUT', raw: { data, type } })).user),
    removeBanner: async () => updateUser((await authed<{ user: User }>('/api/me/banner', { method: 'DELETE' })).user),

    getAchievementCatalog: () => authed('/api/achievements'),
    getProfile: async (userId: string) => (await authed<{ profile: unknown }>(`/api/users/${encodeURIComponent(userId)}/profile`)).profile,
    setPinned: async (codes: string[]) => (await authed<{ pinned: string[] }>('/api/me/pinned', { method: 'PUT', body: { codes } })).pinned,
    getCosmetics: () => authed('/api/cosmetics'),
    setLook: async (patch: unknown) => (await authed<{ style: unknown }>('/api/me/style', { method: 'PATCH', body: patch })).style,
    setStatus: async (status: unknown) => (await authed<{ status: unknown }>('/api/me/status', { method: 'PUT', body: status })).status,
    awardAchievement: (userId: string, code: string) => authed(`/api/users/${encodeURIComponent(userId)}/achievements`, { method: 'POST', body: { code } }),
    revokeAchievement: (userId: string, code: string) =>
      authed(`/api/users/${encodeURIComponent(userId)}/achievements/${encodeURIComponent(code)}`, { method: 'DELETE' }),
    onAchievement: on('achievement'),

    getPresence: async () => presence,
    onPresence: on('presence'),

    // Game detection reads the desktop's process list: not on a phone.
    setGamesConfig: noop,
    getCurrentGame: async () => null,
    onGame: on('game'),
    listWindowedApps: async () => [],
    listKnownGames: async () => [],

    setTrayState: noop,
    setCloseToTray: noop,

    checkForUpdates: async () => ({ state: 'idle' }) as never,
    getUpdateStatus: async () => ({ state: 'idle' }) as never,
    onUpdateStatus: on('update-status'),

    moveUser: (channelId: number, userId: string) => authed(`/api/channels/${channelId}/move`, { method: 'POST', body: { userId } }),
    onMove: on('move'),
    getBanned: async () => banned,
    voiceActivity: () => authed('/api/me/voice-activity', { method: 'POST', body: {} }),
    sendDiag: (kind: string, data: Record<string, unknown>) =>
      authed('/api/me/diag', { method: 'POST', body: { kind, version: `android-${APP_VERSION}`, data } }),
    listDiag: async () => (await authed<{ reports: unknown }>('/api/diag')).reports,
    getWeekly: () => authed('/api/weekly'),
    getFun: () => authed('/api/fun'),
    createBet: (question: string, options: string[]) => authed('/api/bets', { method: 'POST', body: { question, options } }),
    stakeBet: (id: number, option: number, amount: number) => authed(`/api/bets/${Number(id)}/stake`, { method: 'POST', body: { option, amount } }),
    settleBet: (id: number, action: string, winner?: number) => authed(`/api/bets/${Number(id)}/settle`, { method: 'POST', body: { action, winner } }),
    predict: (kind: string, pick: string) => authed('/api/predictions', { method: 'POST', body: { kind, pick } }),
    sealCapsule: (text: string, target: string, openAt: number) => authed('/api/capsules', { method: 'POST', body: { text, target, openAt } }),
    onFun: on('fun'),
    startQuest: (friendId: string) => authed('/api/quests', { method: 'POST', body: { friendId } }),
    getRecap: async (which: 'last' | 'current') =>
      (await authed<{ recap: unknown }>(`/api/recap?week=${which === 'current' ? 'current' : 'last'}`)).recap,
    onWeekly: on('weekly'),
    onAfk: on('afk'),
    onBanned: on('banned'),
    onModeration: on('moderation'),
    listMembers: async () => (await authed<{ members: unknown[] }>('/api/members')).members,
    chatHistory: (c: string, before?: number) => authed(`/api/chat/${conv(c)}?limit=50${before ? `&before=${before}` : ''}`),
    chatSend: (c: string, text: string, replyTo: number | null) => authed(`/api/chat/${conv(c)}`, { method: 'POST', body: { text, replyTo } }),
    chatImage: (c: string, data: Uint8Array, type: string, text: string, replyTo: number | null, w: number, h: number) =>
      authed(`/api/chat/${conv(c)}/image`, {
        method: 'POST',
        raw: { data, type },
        headers: { 'x-echo-text': encodeURIComponent(text), 'x-echo-reply': replyTo ? String(replyTo) : '', 'x-echo-w': String(w), 'x-echo-h': String(h) },
      }),
    chatEdit: (id: number, text: string) => authed(`/api/chat/message/${id}`, { method: 'PATCH', body: { text } }),
    chatDelete: (id: number) => authed(`/api/chat/message/${id}`, { method: 'DELETE' }),
    chatRead: (c: string, id: number) => authed(`/api/chat/${conv(c)}/read`, { method: 'POST', body: { id } }),
    chatTyping: (c: string) => authed(`/api/chat/${conv(c)}/typing`, { method: 'POST', body: {} }),
    chatState: () => authed('/api/chat-state'),
    chatStorage: () => authed('/api/chat-storage'),
    chatCleanup: (days: number) => authed('/api/chat-storage/cleanup', { method: 'POST', body: { days } }),
    chatClear: (c: string) => authed(`/api/chat/${conv(c)}`, { method: 'DELETE' }),
    onChat: on('chat'),
    onChatTyping: on('chat-typing'),
    showWindow: noop,
    flashWindow: noop,
    moderate: (userId: string, action: string, body?: unknown) => {
      const id = encodeURIComponent(userId);
      if (action === 'nickname') return authed(`/api/mod/${id}/nickname`, { method: 'PATCH', body });
      if (action === 'delete') return authed(`/api/users/${id}`, { method: 'DELETE' });
      return authed(`/api/mod/${id}/${action}`, { method: 'POST', body: body ?? {} });
    },
    setHotkeys: async () => ({}),
    onHotkey: on('hotkey'),

    // Screen sharing from the phone comes later.
    getScreenSources: async () => [],
    selectScreenSource: noop,

    getAutostart: async () => false,
    idleSeconds: async () => 0,
    setAutostart: async () => false,

    getAppInfo: async () => ({ version: APP_VERSION, update: null }),
    installUpdate: noop,
    onUpdateReady: on('update-ready'),

    onChannels: on('channels'),
    onServerStatus: on('server-status'),
    onSessionEnded: on('session-ended'),
  };
}
