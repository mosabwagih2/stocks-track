import { useEffect } from 'react';
import { serverEdition } from '@/femini/data';
import { getLocation, opsApi } from '@/femini/data/cpanel/ops';

/**
 * Server edition: while someone is checked in and a workplace is set, the open app tells the server where the phone is
 * every few minutes, so the managers hear when someone left the workplace during the shift. It asks first without a
 * location ("should I send it?"), so nobody is asked for their location unless they are checked in. Nothing is sent
 * while the app is closed or in the background: a website cannot follow a phone then.
 */
const EVERY = 5 * 60e3;
export const ATT_CHANGED = 'femini:attendance';

export function useWorkplacePing() {
  useEffect(() => {
    if (!serverEdition) return;
    let track = false; let busy = false; let last = 0;
    const tick = async (force = false) => {
      if (busy || document.visibilityState !== 'visible' || (!force && Date.now() - last < EVERY - 5000)) return;
      busy = true; last = Date.now();
      try {
        const loc = track ? await getLocation(20000).catch(() => undefined) : undefined;
        const r = await opsApi<{ track: boolean }>('POST', '/api/attendance', { action: 'where', ...(loc ? { loc } : {}) });
        if (r.track && !track && !loc) { track = true; busy = false; last = 0; void tick(true); return; }
        track = r.track;
      } catch { /* offline or signed out: try again later */ } finally { busy = false; }
    };
    const onChange = () => { track = false; void tick(true); };
    const onVisible = () => { void tick(); };
    void tick(true);
    const id = window.setInterval(() => void tick(), 60e3);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener(ATT_CHANGED, onChange);
    return () => { window.clearInterval(id); document.removeEventListener('visibilitychange', onVisible); window.removeEventListener(ATT_CHANGED, onChange); };
  }, []);
}
