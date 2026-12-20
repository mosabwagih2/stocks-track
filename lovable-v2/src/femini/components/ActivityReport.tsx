import { useEffect } from 'react';
import { useRouterState } from '@tanstack/react-router';
import { boot, serverEdition } from '@/femini/data';

/**
 * Server edition: tells the server, about once a minute, that this account is using the app (the activity log in
 * الحضور والفريق › سجل النشاط): one session per opening (a new one after 30 idle minutes), the seconds actually spent
 * on screen (page visible and touched in the last minute), and the pages opened. Nothing about customers is sent.
 */
const IDLE_NEW = 30 * 60e3;
const state = { sid: '', active: 0, lastInput: 0, lastTick: 0, ev: [] as [string, string][], started: false };

function sessionId(): string {
  try {
    const raw = sessionStorage.getItem('femini.act');
    const s = raw ? JSON.parse(raw) as { sid: string; at: number; active: number } : null;
    if (s && Date.now() - s.at < IDLE_NEW) { state.active = s.active; return s.sid; }
  } catch { /* private mode */ }
  state.active = 0;
  return 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}
const remember = () => { try { sessionStorage.setItem('femini.act', JSON.stringify({ sid: state.sid, at: Date.now(), active: state.active })); } catch { /* private mode */ } };

function send(final = false) {
  if (!state.sid) return;
  const ev = state.ev.splice(0);
  remember();
  void fetch('/api/activity', {
    method: 'POST', credentials: 'same-origin', keepalive: final,
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': boot?.csrf ?? '' },
    body: JSON.stringify({ sid: state.sid, active: Math.round(state.active), ev }),
  }).catch(() => { state.ev.unshift(...ev); });
}

/** Records one thing the person did (shown in the log). */
export function logActivity(kind: string, what: string) {
  if (serverEdition) state.ev.push([kind, what]);
}

export function useActivityReport() {
  const path = useRouterState({ select: (s) => s.location.pathname + (s.location.searchStr ?? '') });
  useEffect(() => {
    if (!serverEdition || state.started) return;
    state.started = true;
    state.sid = sessionId();
    state.lastInput = Date.now(); state.lastTick = Date.now();
    const touch = () => {
      const now = Date.now();
      if (now - state.lastInput > IDLE_NEW) { send(); state.sid = sessionId(); }   // back after a long break: a new session
      state.lastInput = now;
    };
    const opts = { passive: true } as const;
    ['pointerdown', 'keydown', 'scroll', 'touchstart'].forEach((e) => addEventListener(e, touch, opts));
    const tick = setInterval(() => {
      const now = Date.now();
      if (document.visibilityState === 'visible' && now - state.lastInput < 60e3) state.active += (now - state.lastTick) / 1000;
      state.lastTick = now;
    }, 5000);
    const report = setInterval(() => { if (document.visibilityState === 'visible') send(); }, 60e3);
    const hide = () => { if (document.visibilityState === 'hidden') send(true); };
    document.addEventListener('visibilitychange', hide);
    send();
    return () => { clearInterval(tick); clearInterval(report); document.removeEventListener('visibilitychange', hide); ['pointerdown', 'keydown', 'scroll', 'touchstart'].forEach((e) => removeEventListener(e, touch)); state.started = false; };
  }, []);
  useEffect(() => { if (serverEdition && !path.startsWith('/factory')) logActivity('page', decodeURIComponent(path)); }, [path]);   // the factory is the admin's alone: never in the activity log others read
}
