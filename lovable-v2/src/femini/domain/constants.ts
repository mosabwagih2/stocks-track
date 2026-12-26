import type { Loc } from './types';

export const LOCS: Loc[] = ['READY', 'DIRTY', 'FACTORY', 'SCRAP', 'LOST'];
/** a pickup or a scan sheet can be recorded on a past day up to this many days back (forgotten uploads) */
export const LOC_AR: Record<string, string> = {
  READY: 'جاهز للبيع', DIRTY: 'هالك نظافة', FACTORY: 'عند المصنع', SCRAP: 'هالك نهائي', LOST: 'مفقود',
  EXT_OPEN: 'رصيد افتتاحي', EXT_FACTORY: 'المصنع', EXT_CH: 'القناة / العميل', EXT_SHOP: 'المحل', EXT_ADJ: 'تسوية جرد', EXT_OFF: 'شطب نهائي', EXT_HOLD: 'هولد (برا)', EXT_COMP: 'اتعوّض (تمت تسويته)',
};
export const LOC_HINT: Record<Loc, string> = {
  READY: 'قابل للبيع', DIRTY: 'يُغسل ثم يعود', FACTORY: 'في الطريق من المصنع', SCRAP: 'لا يمكن إصلاحه', LOST: 'مفقود، بانتظار التسوية',
};
export const LOC_COLOR: Record<Loc, string> = {
  READY: 'bg-ready', DIRTY: 'bg-dirty', FACTORY: 'bg-factory', SCRAP: 'bg-scrap', LOST: 'bg-lost',
};
export const CHANNELS = [
  { id: 'VENDOOR', name: 'Vendoor · فيندور', supported: true },
  { id: 'NOON', name: 'Noon · نون', supported: false },
  { id: 'AMAZON', name: 'Amazon · أمازون', supported: false },
];
export const channelName = (id: string) => CHANNELS.find((c) => c.id === id)?.name ?? id;
export const TYPE_AR: Record<string, string> = {
  OPN: 'رصيد افتتاحي', RCV: 'توريدات المصنع', SCN: 'شحن أوردرات', MOV: 'تغيير حالة', CXL: 'إلغاء أوردر', RTN: 'مرتجعات العملاء', SRT: 'مرتجع المحل', SHP: 'توريد للمحل', CNT: 'جرد', CLN: 'تصنيف حالة', FSD: 'إرسال للمصنع', FRC: 'استلام من المصنع', LOS: 'معالجة المفقود', SWP: 'تبديل مقاس', HLD: 'هولد', MKS: 'خروج أمازون/نون', MKR: 'مرتجع أمازون/نون',
};
/** The letters that say which production line a model belongs to (PAN, BR, SH): a pickup's own code may start with "FC-". */
export const lineBase = (m: string) => m.toUpperCase().replace(/^FC-/, '');
/** The item-code prefix of a model: its code with anything the server does not allow in an item code (a space, in the old
 * model «PAN6 Bundle») turned into "_": «PAN6 Bundle» sizes are PAN6_Bundle-X1-FREE, PAN6_Bundle-X1-L. */
export const skuPrefix = (model: string) => model.replace(/[^A-Za-z0-9_.-]/g, '_');

/**
 * The order colours are shown in (rows of the stock grid, pickers, the production order, the Excel files): black, red, grey,
 * white, beige, then every other colour in the order it had before (the sort is stable). Display only: it never touches a
 * code, a variant or what is saved. A colour is matched by its Arabic name (أ/إ/آ, ى and ة spelt either way) or its code.
 */
const COLOR_FIRST = [['اسود', 'BLK'], ['احمر', 'RED'], ['رمادي', 'GRY'], ['ابيض', 'WHT'], ['بيج', 'BEG']];
export const normColor = (c: string) => c.trim().replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, ' ').toUpperCase();
export const colorRank = (c: string): number => { const n = normColor(c); const i = COLOR_FIRST.findIndex((x) => x.some((y) => normColor(y) === n)); return i < 0 ? COLOR_FIRST.length : i; };
export const colorCmp = (a: string, b: string): number => colorRank(a) - colorRank(b);
/** a copy of `colors` in the shown order */
export const sortColors = (colors: string[]): string[] => [...colors].sort(colorCmp);
