import { describe, expect, it } from 'vitest';
import { orderStatus, orderStory, statusText, stockText, type StoryOrder } from './marketStory';
import type { MkPost } from './market';

const line = (sku: string, status: string, raw: Record<string, string> = {}) => ({ sku, qty: 1, status, raw });
const post = (o: Partial<MkPost> & { item: string }): [string, MkPost] => [`AMAZON|${o.item}`, { id: `AMAZON|${o.item}`, ch: 'AMAZON', order: 'A', code: 'C', date: '2026-12-17', qty: 1, pieces: [{ sku: 'BR1-RED-M', qty: 3 }], doc: 'MKS-0001', at: '2026-12-18T09:00:00.000Z', ret: null, ...o }];
const order = (o: Partial<StoryOrder> = {}): StoryOrder => ({ ch: 'AMAZON', order: 'A', ordered: '2026-12-17T14:16:00Z', lines: { i1: line('FC-BR1-M', 'Pending') }, events: [{ at: '2026-12-17 14:20:00', k: 'new', status: 'Pending' }], ...o });
const texts = (o: StoryOrder, posts = new Map<string, MkPost>()) => orderStory(o, posts).map((x) => x.text);

describe('the short story of an Amazon / noon order', () => {
  it('columns added to the sheet and the first reading are not steps', () => {
    const f = (k: string, to: string) => ({ at: '2026-12-17 14:30:00', k: 'field' as const, item: 'i1', f: k, from: '', to });
    expect(texts(order({ events: [...order().events, f('Date', '12/17/2026'), f('Month', '12'), f('Parent', 'FC-BR1')] }))).toEqual(['العميل طلب الأوردر']);
  });
  it('says each state in Arabic, and an unknown one as it is written', () => {
    const t = (s: string) => statusText('AMAZON', s).text;
    expect([t('Pending'), t('Pending - Waiting for Pick Up'), t('Shipped'), t('Shipped - Out for Delivery'), t('Shipped - Delivered to Buyer'), t('Shipped - Returning to Seller'), t('Shipped - Returned to Seller'), t('Cancelled')])
      .toEqual(['مستني الشحن', 'متجهز ومستني المندوب', 'اتشحن', 'مع المندوب للتسليم', 'اتسلّم للعميل', 'راجع في الطريق', 'رجع من غير ما يتسلّم', 'اتلغى']);
    expect(statusText('NOON', 'processing').text).toBe('مستني الشحن'); expect(statusText('NOON', 'processing', '12/13/2026 18:00').text).toBe('اتشحن');
    expect(statusText('NOON', 'CIR').text).toBe('رجع بعد ما اتسلّم'); expect(t('Shipped - Something New')).toBe('Shipped - Something New');
    expect(orderStatus('AMAZON', [{ status: 'Shipped' }, { status: 'Shipped' }]).length).toBe(1);
  });
  it('an order first read after it was shipped says it was before that', () => {
    expect(orderStory(order({ lines: { i1: line('X', 'Shipped') }, events: [{ at: '2026-12-19 08:00:00', k: 'new', status: 'Shipped' }] }), new Map())[1]).toMatchObject({ text: 'اتشحن', before: true });
  });
  it('lines moving together are one step; one line alone names its code', () => {
    const ev = (item: string, at: string) => ({ at, k: 'status' as const, item, sku: item, from: 'Pending', to: 'Shipped' });
    const o = order({ lines: { i1: line('S1', 'Shipped'), i2: line('S2', 'Shipped') }, events: [ev('i1', '2026-12-18 08:00:00'), ev('i2', '2026-12-18 08:00:00')] });
    const posts = new Map([post({ item: 'i1' }), post({ item: 'i2' })]);
    expect(texts(o, posts)).toEqual(['العميل طلب الأوردر', 'اتشحن', 'اتخصم من المخزن: 6 قطع · MKS-0001']);
    expect(stockText(o, posts).text).toBe('اتخصم 6 قطع');
    const apart = orderStory({ ...o, events: [ev('i1', '2026-12-18 08:00:00'), ev('i2', '2026-12-19 08:00:00')] }, posts);
    expect(apart.filter((x) => x.text === 'اتشحن').map((x) => x.codes)).toEqual([['S1'], ['S2']]);
  });
  it('says where the order stands with the stock', () => {
    const shipped = order({ lines: { i1: line('S1', 'Shipped') } }); const s = (p?: Partial<MkPost>, o = shipped) => stockText(o, new Map(p ? [post({ item: 'i1', ...p })] : [])).text;
    expect(s(undefined, order())).toBe('لسه ما خرجش من المخزن'); expect(s()).toBe('خرج ولسه ما اتخصمش');
    expect(s({ pre: true })).toBe('خرج قبل الجرد، فما اتخصمش من الرصيد'); expect(s({ wait: { at: '2026-12-18T09:00:00Z' } })).toBe('خرج والرصيد لا يسمح، لسه ما اتخصمش');
    expect(s({ ret: { how: 'received', doc: 'MKR-1', at: '2026-12-20T09:00:00Z', by: 'A', pieces: [], note: '' } })).toBe('المرتجع رجع المخزن');
    expect(s(undefined, order({ lines: { i1: line('S1', 'Cancelled') } }))).toBe('ما خرجش من المخزن');
  });
});
