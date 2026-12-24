import { amazonState, noonState, postId, RETURN_KIND_AR, type Channel, type MkPost, type MkState } from './market';

/**
 * The story of one Amazon / noon order in plain words: only what happened to the order (ordered, shipped, delivered,
 * cancelled, came back) and what the warehouse did with it. What the sheet says in English is said in Arabic; a column added
 * to the sheet or changed in it is not a step (the sheet's own columns stay readable under the order).
 */
export type StoryTone = 'good' | 'warn' | 'crit' | 'info' | 'neutral';
export interface StatusText { text: string; tone: StoryTone; state: MkState }
export interface OrderLine { sku: string; qty: number; status: string; raw: Record<string, string> }
export interface OrderEvent { at: string; k: 'new' | 'status' | 'line' | 'field'; item?: string; sku?: string; status?: string; from?: string; to?: string; f?: string }
export interface StoryOrder { ch: Channel; order: string; ordered: string; lines: Record<string, OrderLine>; events: OrderEvent[] }
/** `before`: it was already so when it was first read; the real time is not known, only that it was earlier */
export interface Step { at: string; text: string; tone: StoryTone; before?: true; codes?: string[] }

/** the server's times are UTC "Y-m-d H:i:s" */
export const serverTime = (t: string) => (t ? `${t.replace(' ', 'T')}Z` : '');
/** a sheet time: Amazon's ISO, or noon's "12/11/2026 10:00" (taken as Cairo time) */
export function sheetTime(s: string): string {
  if (!s) return '';
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/.exec(s);
  if (m) return new Date(`${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}T${(m[4] ?? '0').padStart(2, '0')}:${m[5] ?? '00'}:00+02:00`).toISOString();
  const t = Date.parse(s); return Number.isFinite(t) ? new Date(t).toISOString() : '';
}

/** what the channel's own state means; one we do not know is shown as it is written */
export function statusText(ch: Channel, status: string, shippedAt = ''): StatusText {
  const s = status.trim().toLowerCase(); const state = ch === 'AMAZON' ? amazonState(s) : noonState(s, shippedAt);
  const is = (text: string, tone: StoryTone): StatusText => ({ text, tone, state });
  if (!s) return is('من غير حالة', 'neutral');
  if (state === 'cancel') return is('اتلغى', 'crit');
  if (/\blost\b/.test(s)) return is('ضاع في الشحن', 'crit');
  if (/damaged/.test(s)) return is('اتلف في الشحن', 'crit');
  if (/waiting for pick/.test(s)) return is('متجهز ومستني المندوب', 'warn');
  if (state === 'pending') return is('مستني الشحن', 'warn');
  if (/reject/.test(s)) return is('العميل رفض يستلمه', 'crit');
  if (/could not be delivered|undelivered/.test(s)) return is('ما اتسلمش للعميل', 'crit');
  if (/returning/.test(s)) return is('راجع في الطريق', 'crit');
  if (s === 'cir') return is(RETURN_KIND_AR.customer, 'crit');
  if (state === 'back') return is(RETURN_KIND_AR.rto, 'crit');
  if (state === 'done') return is('اتسلّم للعميل', 'good');
  if (/out for delivery/.test(s)) return is('مع المندوب للتسليم', 'info');
  if (/^shipped$|picked up|^processing$|^created$|^confirmed$/.test(s)) return is('اتشحن', 'info');
  return is(status.trim(), 'info');
}

/** the states of an order's lines, each said once */
export function orderStatus(ch: Channel, lines: { status: string; shipped?: string }[]): StatusText[] {
  const m = new Map<string, StatusText>(); for (const l of lines) { const t = statusText(ch, l.status, l.shipped ?? ''); if (!m.has(t.text)) m.set(t.text, t); }
  return [...m.values()];
}

const total = (ps: MkPost[]) => ps.reduce((a, p) => a + p.pieces.reduce((b, x) => b + x.qty, 0), 0);
const word = (n: number) => (n === 1 ? 'قطعة واحدة' : n === 2 ? 'قطعتين' : `${n} ${n <= 10 ? 'قطع' : 'قطعة'}`);

export function orderPosts(o: StoryOrder, posts: Map<string, MkPost>): MkPost[] {
  return Object.keys(o.lines).map((item) => posts.get(postId(o.ch, item))).filter((p): p is MkPost => !!p);
}

/** where the order stands with our own stock, in one line */
export function stockText(o: StoryOrder, posts: Map<string, MkPost>): { text: string; tone: StoryTone } {
  const ps = orderPosts(o, posts); const lines = Object.entries(o.lines).map(([item, l]) => ({ item, state: statusText(o.ch, l.status, l.raw.shipment_timestamp).state }));
  const had = new Set(ps.map((p) => p.item)); const left = lines.filter((l) => !had.has(l.item) && l.state !== 'pending' && l.state !== 'cancel').length;
  if (ps.some((p) => p.wait)) return { text: 'خرج والرصيد لا يسمح، لسه ما اتخصمش', tone: 'crit' };
  if (ps.some((p) => p.count)) return { text: 'المرتجع اتعدّ ومستني موافقة', tone: 'warn' };
  const back = ps.filter((p) => p.ret?.how === 'received');
  if (back.length) return { text: back.length === ps.length ? 'المرتجع رجع المخزن' : 'جزء من الأوردر رجع المخزن', tone: 'good' };
  const out = ps.filter((p) => !p.pre);
  if (out.length) return { text: `اتخصم ${word(total(out))}${left ? '، وباقي لسه ما اتخصمش' : ''}`, tone: left ? 'warn' : 'good' };
  if (ps.length) return { text: 'خرج قبل الجرد، فما اتخصمش من الرصيد', tone: 'neutral' };
  if (left) return { text: 'خرج ولسه ما اتخصمش', tone: 'warn' };
  return lines.every((l) => l.state === 'cancel') ? { text: 'ما خرجش من المخزن', tone: 'neutral' } : { text: 'لسه ما خرجش من المخزن', tone: 'neutral' };
}

export function orderStory(o: StoryOrder, posts: Map<string, MkPost>): Step[] {
  const items = Object.keys(o.lines); const steps: (Step & { items?: string[] })[] = [];
  const add = (at: string, text: string, tone: StoryTone, item?: string, before?: true) => {
    if (!at) return;
    const same = steps.find((x) => x.at === at && x.text === text);   // the lines of one order moving together are one step
    if (same) { if (item && same.items && !same.items.includes(item)) same.items.push(item); return; }
    steps.push({ at, text, tone, ...(item ? { items: [item] } : {}), ...(before ? { before } : {}) });
  };
  const shipped = (item?: string) => (item && o.lines[item]?.raw.shipment_timestamp) || '';
  add(sheetTime(o.ordered), 'العميل طلب الأوردر', 'neutral');
  for (const [item] of Object.entries(o.lines)) add(sheetTime(shipped(item)), 'اتشحن', 'info', item);
  for (const e of o.events) {
    const at = serverTime(e.at);
    if (e.k === 'new') {
      for (const s of (e.status ?? '').split('، ')) {
        const t = statusText(o.ch, s); if (!s || t.state === 'pending' || (t.text === 'اتشحن' && items.some(shipped))) continue;
        add(at, t.text, t.tone, undefined, true);
      }
    } else if (e.k === 'status') {
      const t = statusText(o.ch, e.to ?? '', shipped(e.item)); const was = statusText(o.ch, e.from ?? '');
      if (t.text === was.text || (t.text === 'اتشحن' && shipped(e.item))) continue;
      add(at, t.text, t.tone, e.item);
    } else if (e.k === 'line') add(at, 'صنف اتضاف للأوردر', 'info', e.item);
    else if (e.f === 'quantity' && Number(e.from) > 0 && Number(e.to) > 0) add(at, `العدد اتغير من ${e.from} لـ ${e.to}`, 'warn', e.item);
    else if ((e.f === 'sku' || e.f === 'partner_sku') && e.from && e.to) add(at, `الكود اتغير من ${e.from} لـ ${e.to}`, 'warn', e.item);
  }
  // what the warehouse did; the lines that left on one document are one step
  const docs = new Map<string, MkPost[]>();
  for (const p of orderPosts(o, posts)) {
    if (p.wait) add(p.wait.at, 'خرج والرصيد لا يسمح: مستني تأكيد الخروج', 'crit', p.item);
    else if (!p.pre) { if (p.waited) add(p.waited, 'خرج والرصيد ما كانش يسمح وقتها', 'warn', p.item); const k = `${p.doc}|${p.at}`; docs.set(k, [...(docs.get(k) ?? []), p]); }
    if (p.count) add(p.count.at, p.count.state === 'rejected' ? 'عدّ المرتجع رجع للمخزن يتراجع' : `المرتجع اتعدّ (${p.count.by}) ومستني موافقة`, 'warn', p.item);
    if (p.ret) add(p.ret.at, p.ret.how === 'received' ? `المرتجع وصل المخزن (${p.ret.by})${p.ret.doc ? ` · ${p.ret.doc}` : ''}` : `اتقفل من غير مرتجع (${p.ret.by})${p.ret.note ? `: ${p.ret.note}` : ''}`, p.ret.how === 'received' ? 'good' : 'warn', p.item);
  }
  for (const ps of docs.values()) for (const p of ps) add(p.at, `اتخصم من المخزن: ${word(total(ps))} · ${p.doc}`, 'good', p.item);
  return steps.sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).map(({ items: on, ...x }) => (on && on.length < items.length ? { ...x, codes: [...new Set(on.map((i) => o.lines[i]?.sku ?? i))] } : x));
}
