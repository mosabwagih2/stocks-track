import { useEffect, type RefObject } from 'react';

/**
 * Phone only: a finger dragged right → left opens the side menu (it sits on the right, the start edge in Arabic), and a drag
 * left → right on the open menu (or its backdrop) closes it, with the very animation of the menu button.
 *
 * It must never steal a scroll, so a gesture counts only when:
 *  - the screen is a phone's (under 768px) and no sheet or dialog is open;
 *  - it is clearly sideways: decided after 12px of movement, sideways at least twice as much as up / down (a vertical
 *    scroll is left alone for the rest of that touch);
 *  - it does not start on a field, a chart, a slider or an element marked data-no-swipe;
 *  - nothing under the finger scrolls sideways (a wide table, a row of tabs): there it never opens;
 *  - it goes 50px that way.
 * It starts anywhere on the screen, not only at the very edge: the phone's own edge gestures (back / forward) keep the edge.
 */
const LOCK = 12;          // px before deciding sideways or not
const RATIO = 2;          // sideways must be this many times the vertical movement
const GO = 50;            // px sideways that make it a menu swipe

/** a field, a chart, a slider, a dialog or anything marked data-no-swipe: never a menu gesture */
function blocked(t: EventTarget | null): boolean {
  for (let el = t as HTMLElement | null; el && el !== document.body; el = el.parentElement) {
    if (el.matches('input, textarea, select, [contenteditable], [data-no-swipe], .chart-surface, .recharts-wrapper, [role=dialog]')) return true;
  }
  return false;
}
/** anything under the finger that scrolls sideways (a wide table, a row of tabs): there the swipe is never the menu */
function scrollsSideways(t: EventTarget | null): boolean {
  for (let el = t as HTMLElement | null; el && el !== document.body; el = el.parentElement) {
    if (el.scrollWidth <= el.clientWidth + 2) continue;
    const o = getComputedStyle(el).overflowX; if (o === 'auto' || o === 'scroll') return true;
  }
  return false;
}

export function useSwipeMenu(menu: boolean, setMenu: (v: boolean) => void, nav: RefObject<HTMLElement | null>, backdrop: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const phone = window.matchMedia('(max-width: 767px)');
    let s: { x: number; y: number; mode: 'wait' | 'off' } | null = null;
    const start = (e: TouchEvent) => {
      s = null;
      if (!phone.matches || e.touches.length !== 1 || document.querySelector('[aria-modal="true"]')) return;
      const target = e.target as HTMLElement | null;
      if (!menu && (blocked(target) || scrollsSideways(target))) return;   // where the page scrolls sideways, sideways is the scroll
      if (menu && !(nav.current?.contains(target) || backdrop.current?.contains(target))) return;
      s = { x: e.touches[0].clientX, y: e.touches[0].clientY, mode: 'wait' };
    };
    const move = (e: TouchEvent) => {
      if (!s || s.mode === 'off') return;
      const dx = e.touches[0].clientX - s.x, dy = e.touches[0].clientY - s.y;
      if (Math.abs(dx) < LOCK && Math.abs(dy) < LOCK) return;
      // opening wants the finger going left (dx < 0); closing, going right; and clearly sideways, else it is a scroll
      const fwd = document.documentElement.dir === 'ltr' ? -dx : dx;   // the English menu sits on the left: everything mirrored
      const right = menu ? fwd > 0 : fwd < 0;
      if (!right || Math.abs(dx) < RATIO * Math.abs(dy)) { s.mode = 'off'; return; }
      if (Math.abs(dx) < GO) return;
      // far enough: the menu opens (or closes) exactly as the menu button does it, with the same animation
      s.mode = 'off'; setMenu(!menu);
    };
    const end = () => { s = null; };
    addEventListener('touchstart', start, { passive: true });
    addEventListener('touchmove', move, { passive: true });
    addEventListener('touchend', end, { passive: true });
    addEventListener('touchcancel', end, { passive: true });
    return () => { removeEventListener('touchstart', start); removeEventListener('touchmove', move); removeEventListener('touchend', end); removeEventListener('touchcancel', end); };
  }, [menu, setMenu, nav, backdrop]);
}
