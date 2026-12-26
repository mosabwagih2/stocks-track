/**
 * What every <tag> of the app compiles to (vite.cpanel.config.ts: jsxImportSource). In Arabic it is React's own runtime,
 * untouched. In English the texts of an HTML element (its children and its title / placeholder / label) are translated as
 * the element is made. Only HTML elements: a component always gets the props it was given.
 */
import * as R from 'react/jsx-runtime';
import { isValidElement, type ElementType, type ReactNode } from 'react';
import { english, HOLE, trHead, trHit } from './tr';

export const Fragment = R.Fragment;
export type { JSX } from 'react';

type Props = Record<string, unknown> & { children?: ReactNode };
const AR = /[\u0600-\u06ff]/;
const ATTRS = ['title', 'placeholder', 'aria-label', 'alt', 'aria-description', 'aria-valuetext', 'label'];
/** components from libraries that put their children straight into a tag (<Link>) */
const plain = new Set<unknown>();
export const translateInside = (...types: unknown[]) => types.forEach((t) => plain.add(t));

const textOf = (n: ReactNode): string => (typeof n === 'string' || typeof n === 'number' ? String(n) : Array.isArray(n) ? n.map(textOf).join('') : isValidElement(n) ? textOf((n.props as Props).children) : '');
const isText = (c: unknown): c is string | number => typeof c === 'string' || typeof c === 'number';

/** «5 ← 3»: from the first to the second, the way each page is read */
const arrow = (s: string) => (s.includes('←') ? s.replace(/←/g, '→') : s);

/** The children of one tag are one sentence: its texts and numbers, with a mark where an element stands. */
export function translateChildren(c: ReactNode): ReactNode {
  if (typeof c === 'string') return AR.test(c) ? trHit(c).text : arrow(c);
  if (!Array.isArray(c)) return c;
  const kids = c.map((x: ReactNode) => (Array.isArray(x) ? translateChildren(x) : typeof x === 'string' && !AR.test(x) ? arrow(x) : x)) as ReactNode[];
  if (!kids.some((x) => typeof x === 'string' && AR.test(x))) return kids.some((x, i) => x !== c[i]) ? kids : c;
  const mark = (i: number) => String.fromCharCode(HOLE + i);
  const numOf = (h: string) => textOf(kids[h.charCodeAt(0) - HOLE]);
  const whole = kids.map((x, i) => (isText(x) ? String(x) : mark(i))).join('');
  const [, a, mid, b] = /^([\s\ue000-\ue7ff]*)([\s\S]*?)([\s\ue000-\ue7ff]*)$/.exec(whole)!;
  const full = trHit(whole, numOf); const inner = trHit(mid, numOf);   // with and without the icons around the text
  const out = full.score >= inner.score && full.score > 0 ? full.text : inner.score > 0 ? a + inner.text + b
    : whole.split(/([\ue000-\ue7ff])/).map((x, i) => (i % 2 ? x : trHit(x).text)).join('');
  const bits = out.split(/([\ue000-\ue7ff])/); const order = bits.filter((_, i) => i % 2).join('');
  // Same order as the source: every child keeps its place (React keeps the state of a field by its place).
  if (order === whole.replace(/[^\ue000-\ue7ff]/g, '')) {
    const res: ReactNode[] = [...kids]; let i = 0, fits = true;
    bits.forEach((text, j) => {
      if (j % 2) { i++; return; }
      let put = false; for (; i < kids.length && isText(kids[i]); i++) { res[i] = put ? '' : text; put = true; }
      if (!put && text.trim()) fits = false;
    });
    if (fits) return res;
  }
  const used = new Set(order); const lost = kids.flatMap((x, i) => (isText(x) || used.has(mark(i)) ? [] : [x]));
  return [...bits.map((x, i) => (i % 2 ? kids[x.charCodeAt(0) - HOLE] : x)), ...lost];
}

function shown(type: unknown, props: Props): Props {
  if (props.translate === 'no' || type === 'style' || type === 'script') return props;
  let p = props; const set = (k: string, v: unknown) => { if (p === props) p = { ...props }; p[k] = v; };
  for (const a of ATTRS) { const v = props[a]; if (typeof v === 'string' && AR.test(v)) set(a, trHit(v).text); }
  if (props.dir === 'rtl') set('dir', 'ltr');   // written for the Arabic page; the English one reads the other way
  if (type === 'option' && props.value === undefined) set('value', textOf(props.children));   // an option without a value is worth its text
  const c = type === 'th' && typeof props.children === 'string' ? trHead(props.children) : translateChildren(props.children); if (c !== props.children) set('children', c);
  return p;
}
const make = <A extends unknown[]>(fn: (type: ElementType, props: Props, ...rest: A) => ReactNode) => (type: ElementType, props: Props, ...rest: A) =>
  fn(type, english() && props && (typeof type === 'string' || type === R.Fragment || plain.has(type)) ? shown(type, props) : props, ...rest);

export const jsx = make(R.jsx as never) as typeof R.jsx;
export const jsxs = make(R.jsxs as never) as typeof R.jsxs;
export { make };
