import { useEffect, type RefObject } from 'react';

/**
 * Phone only: a finger dragged right → left opens the side menu (it sits on the right, the start edge in Arabic), and a drag
 * left → right on the open menu (or its backdrop) closes it. The menu follows the finger, so a gesture can always be taken
 * back by moving the finger back.
 *
 * It must never steal a scroll, so a gesture counts only when:
 *  - the screen is a phone's (under 768px) and no sheet or dialog is open;
 *  - it is clearly sideways: decided after 12px of movement, sideways at least twice as much as up / down (a vertical
 *    scroll is left alone for the rest of that touch);
 *  - it does not start on a field, a chart, a slider or an element marked data-no-swipe;
 *  - nothing under the finger can still scroll that way (a wide table scrolls first; once at its end, the menu may come);
 *  - it goes far enough (a quarter of the menu) or is a quick flick; otherwise the menu goes back where it was.
 * It starts anywhere on the screen, not only at the very edge: the phone's own edge gestures (back / forward) keep the edge.
 */
const LOCK = 12;          // px before deciding sideways or not
const RATIO = 2;          // sideways must be this many times the vertical movement
const OPEN_PART = 0.25;   // of the menu's width
const FLICK = 0.5;        // px per ms

/** a field, a chart, a slider, a dialog or anything marked data-no-swipe: never a menu gesture */
function blocked(t: EventTarget | null): boolean {
  for (let el = t as HTMLElement | null; el && el !== document.body; el = el.parentElement) {
    if (el.matches('input, textarea, select, [contenteditable], [data-no-swipe], .chart-surface, .recharts-wrapper, [role=dialog]')) return true;
  }
  return false;
}
/**
 * Something under the finger that can still scroll the way the finger goes (a wide table, a row of tabs): the drag is
 * its scroll, not the menu. Finger going left shows what is to the right; in a right-to-left box scrollLeft runs from 0
 * (its start, the right end) down to negative numbers.
 */
function scrollsThatWay(t: EventTarget | null, fingerLeft: boolean): boolean {
  for (let el = t as HTMLElement | null; el && el !== document.body; el = el.parentElement) {
    if (el.scrollWidth <= el.clientWidth + 2) continue;
    const o = getComputedStyle(el).overflowX; if (o !== 'auto' && o !== 'scroll') continue;
    const rtl = getComputedStyle(el).direction === 'rtl'; const max = el.scrollWidth - el.clientWidth;
    const toRight = rtl ? el.scrollLeft < -1 : el.scrollLeft < max - 1;   // room to show more on the right
    const toLeft = rtl ? el.scrollLeft > -max + 1 : el.scrollLeft > 1;
    if (fingerLeft ? toRight : toLeft) return true;
  }
  return false;
}

export function useSwipeMenu(menu: boolean, setMenu: (v: boolean) => void, nav: RefObject<HTMLElement | null>, backdrop: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const phone = window.matchMedia('(max-width: 767px)');
    let s: { x: number; y: number; t: number; mode: 'wait' | 'drag' | 'off'; w: number; dx: number; target: EventTarget | null } | null = null;
    const set = (offset: number | null) => {   // offset: px the menu is pushed out to the right (0 = fully open); null = back to the classes
      const n = nav.current, b = backdrop.current; if (!n || !b) return;
      if (offset === null) { n.style.translate = ''; n.style.transition = ''; n.style.visibility = ''; b.style.opacity = ''; b.style.transition = ''; b.style.pointerEvents = ''; return; }
      n.style.transition = 'none'; b.style.transition = 'none';
      n.style.visibility = 'visible'; n.style.translate = `${offset}px 0`;
      b.style.opacity = String(Math.max(0, 1 - offset / s!.w)); b.style.pointerEvents = 'auto';
    };
    const start = (e: TouchEvent) => {
      s = null;
      if (!phone.matches || e.touches.length !== 1 || document.querySelector('[aria-modal="true"]')) return;
      const target = e.target as HTMLElement | null;
      if (!menu && blocked(target)) return;
      if (menu && !(nav.current?.contains(target) || backdrop.current?.contains(target))) return;
      const w = nav.current?.offsetWidth ?? 288;
      s = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now(), mode: 'wait', w, dx: 0, target };
    };
    const move = (e: TouchEvent) => {
      if (!s || s.mode === 'off') return;
      const dx = e.touches[0].clientX - s.x, dy = e.touches[0].clientY - s.y;
      if (s.mode === 'wait') {
        if (Math.abs(dx) < LOCK && Math.abs(dy) < LOCK) return;
        // opening wants the finger going left (dx < 0); closing, going right
        const right = menu ? dx > 0 : dx < 0;
        if (!right || Math.abs(dx) < RATIO * Math.abs(dy)) { s.mode = 'off'; return; }
        if (!menu && scrollsThatWay(s.target, dx < 0)) { s.mode = 'off'; return; }   // the table scrolls; at its end, the menu may come
        s.mode = 'drag'; s.x = e.touches[0].clientX; s.t = Date.now();   // start following from here: no jump
        return;
      }
      e.preventDefault();   // dragging the menu: the page does not scroll under the finger
      s.dx = e.touches[0].clientX - s.x;
      set(menu ? Math.min(s.w, Math.max(0, s.dx)) : Math.max(0, s.w + Math.min(0, s.dx)));
    };
    const end = () => {
      if (!s || s.mode !== 'drag') { s = null; return; }
      const went = Math.abs(s.dx); const fast = went / Math.max(1, Date.now() - s.t) > FLICK && went > 30;
      const done = went > s.w * OPEN_PART || fast;
      const n = nav.current, b = backdrop.current;
      if (n && b) { n.style.transition = ''; b.style.transition = ''; }
      // the new state first, then the hand lets go: it animates from where the finger left it (no flash back)
      if (done) setMenu(!menu);
      requestAnimationFrame(() => requestAnimationFrame(() => set(null)));
      s = null;
    };
    addEventListener('touchstart', start, { passive: true });
    addEventListener('touchmove', move, { passive: false });
    addEventListener('touchend', end, { passive: true });
    addEventListener('touchcancel', end, { passive: true });
    return () => { removeEventListener('touchstart', start); removeEventListener('touchmove', move); removeEventListener('touchend', end); removeEventListener('touchcancel', end); };
  }, [menu, setMenu, nav, backdrop]);
}
