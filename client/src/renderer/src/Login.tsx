import { useState } from 'preact/hooks';
import type { Session } from '../../shared/types';
import { Contact } from './Contact';
import { isMobileApp } from './platform/install';

const DEFAULT_SERVER = 'echo-voice.duckdns.org:8443';

type Mode = 'invite' | 'link';

export function Login({ onDone, notice }: { onDone: (s: Session) => void; notice: string | null }) {
  // On the phone most people already have an account (on the PC): start with the code.
  const [mode, setMode] = useState<Mode>(isMobileApp ? 'link' : 'invite');
  const [server, setServer] = useState(DEFAULT_SERVER);
  const [invite, setInvite] = useState('');
  const [nickname, setNickname] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: Event) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onDone(
        mode === 'invite'
          ? await window.echo.join({ serverUrl: server, invite, nickname })
          : await window.echo.linkDevice({ serverUrl: server, code }),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="login">
      <form class="login-card" onSubmit={submit}>
        <div class="brand">
          <span class="brand-mark" />
          <h1 class="brand-word">ECHO</h1>
        </div>
        <div class="segmented login-modes">
          <button type="button" class={mode === 'link' ? 'active' : ''} onClick={() => setMode('link')}>
            У меня есть аккаунт
          </button>
          <button type="button" class={mode === 'invite' ? 'active' : ''} onClick={() => setMode('invite')}>
            Я новенький
          </button>
        </div>
        <p class="muted">
          {mode === 'invite'
            ? 'Заходи по инвайту от друзей'
            : 'В Echo на компьютере: Настройки → Профиль → «Войти на другом устройстве». Введи код отсюда.'}
        </p>

        {notice && <div class="notice">{notice}</div>}

        <label>
          Сервер
          <input value={server} onInput={(e) => setServer(e.currentTarget.value)} required />
        </label>
        {mode === 'invite' ? (
          <>
            <label>
              Инвайт-код
              <input
                value={invite}
                onInput={(e) => setInvite(e.currentTarget.value.toUpperCase())}
                placeholder="XXXXX-XXXXX"
                required
              />
            </label>
            <label>
              Ник
              <input value={nickname} onInput={(e) => setNickname(e.currentTarget.value)} maxLength={32} required />
            </label>
          </>
        ) : (
          <label>
            Код входа
            <input
              value={code}
              onInput={(e) => setCode(e.currentTarget.value.toUpperCase())}
              placeholder="XXXX-XXXX"
              autoCapitalize="characters"
              autoComplete="one-time-code"
              required
            />
          </label>
        )}

        {error && (
          <div class="error">
            {error}
            {error === 'Сервер недоступен' && (
              <div class="tiny">Скорее всего, сервер сейчас выключен — попробуй позже.</div>
            )}
          </div>
        )}

        <button class="primary" type="submit" disabled={busy}>
          {busy ? 'Входим…' : 'Войти'}
        </button>
        <Contact prefix="Нет инвайта или не получается зайти? Пиши в Telegram" />
      </form>
    </div>
  );
}
