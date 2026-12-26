import { COLOR_SPELLINGS } from '@/femini/domain/colors';
import { normColor } from '@/femini/domain/constants';

/**
 * The English of the words that come from the data, not from the app's own sentences: colours, governorates, the catalog's
 * product names, months and weekdays. `knownWords` turns «26 ديسمبر», «BR2 احمر L» or «احمر تطعيم اسود» into English when
 * every Arabic word in it is known, and leaves anything else (a note, a person's name, a file's name) exactly as it was written.
 */
export const DATA_EN: Record<string, string> = {
  // governorates, as Vendoor writes them
  القاهرة: 'Cairo', الجيزة: 'Giza', الأسكندرية: 'Alexandria', الإسكندرية: 'Alexandria', الاسكندرية: 'Alexandria', القليوبية: 'Qalyubia', الدقهلية: 'Dakahlia', الشرقية: 'Sharqia',
  الغربية: 'Gharbia', 'البحر الأحمر': 'Red Sea', المنوفية: 'Monufia', البحيرة: 'Beheira', الإسماعيلية: 'Ismailia', الاسماعيلية: 'Ismailia', قنا: 'Qena', دمياط: 'Damietta', سوهاج: 'Sohag',
  أسيوط: 'Asyut', اسيوط: 'Asyut', الفيوم: 'Faiyum', أسوان: 'Aswan', اسوان: 'Aswan', 'كفر الشيخ': 'Kafr El Sheikh', 'جنوب سيناء': 'South Sinai', 'شمال سيناء': 'North Sinai',
  'شمال سيناء ( خارج التغطية )': 'North Sinai (not covered)', المنيا: 'Minya', السويس: 'Suez', مطروح: 'Matrouh', 'مرسى مطروح': 'Matrouh', 'بني سويف': 'Beni Suef', الأقصر: 'Luxor', الاقصر: 'Luxor',
  'بور سعيد': 'Port Said', بورسعيد: 'Port Said', 'الوادي الجديد': 'New Valley', 'الساحل الشمالي': 'North Coast', 'خارج التغطية': 'not covered',
  // product names and units
  'باندل خمس قطع': 'Five-piece bundle', بوندل: 'Bundle', 'بيجامة فرو': 'Fur pyjamas', 'بيجامة قلوب': 'Hearts pyjamas', بيجامة: 'Pyjamas', بانتي: 'Panty', برا: 'Bra', متر: 'm',
  دانتيل: 'Lace', الروب: 'Robe', روب: 'Robe', القميص: 'Nightshirt', قميص: 'Shirt', مطرزات: 'Embroidered', 'سبورت برا مبطن': 'Padded sports bra', 'سبورت برا': 'Sports bra', 'برا حماله رفيعه': 'Thin-strap bra', 'برا حمالة رفيعة': 'Thin-strap bra',
  'هوت شورت': 'Hot shorts', شورت: 'Shorts', باندل: 'Bundle', طقم: 'Set', ترينج: 'Tracksuit', تيشيرت: 'T-shirt', فستان: 'Dress', لانجري: 'Lingerie',
  // short words that mean another thing beside a number or a period
  'من {0:n}': 'of {0}', 'مرتجع {0:n}': 'Returned {0}', 'من {0} أيام': '{0} {0#day|days} ago', 'من يوم': '1 day ago', 'من يومين': '2 days ago', '{0} طلب': '{0} needed', 'بالـصنف': 'in items', 'بالـقطعة': 'in pieces', 'بالـقطع': 'in pieces', 'بالـأوردر': 'in orders',
  // left from the file names and the first stock count
  النظام: 'System', اضافي: 'extra', إضافي: 'extra',
};
/** colours whose first English spelling is not the name to show, or that two rows share */
const COLOR_EN: Record<string, string> = {
  رمادي: 'Gray', رصاصي: 'Lead gray', رماد: 'Ash gray', زيتى: 'Olive', موف: 'Mauve', طوبي: 'Brick', نبيتي: 'Burgundy', بترولي: 'Petrol', زهري: 'Royal blue', لبني: 'Baby blue', جملي: 'Camel',
  جنزاري: 'Verdigris', هافان: 'Havana', هافانا: 'Havana', فيراني: 'Smoke gray', حديدي: 'Steel gray', دخاني: 'Smoke gray', فسفوري: 'Neon yellow', ملون: 'Multicolour', الوان: 'Multicolour',
  كموني: 'Cumin', عسلي: 'Honey', خمري: 'Wine red', عنابي: 'Maroon', نبيذي: 'Wine red', مشمشي: 'Apricot', فحمي: 'Charcoal', تركواز: 'Turquoise', بنفسجي: 'Purple', سيمون: 'Salmon', زجاجي: 'Bottle green',
};
const PARTS: Record<string, string> = { غامق: 'dark', داكن: 'dark', فاتح: 'light', لون: '', ساده: 'plain', سادة: 'plain', نعل: 'sole', دانتيل: 'lace', مطفي: 'dusty', ملكي: 'royal' };
const TRIM = /^(.+?)\s+(?:تطعيم|بتطعيم|مطعم)\s+(.+)$/; const AND = /^(.+?)\s+(?:في|فى|على|علي|و)\s+(.+)$/;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function knownWords(dict: Record<string, string>): (s: string) => string {
  const color = new Map<string, string>();
  for (const [ar, en] of Object.entries(COLOR_EN)) color.set(normColor(ar), en);
  for (const names of COLOR_SPELLINGS) {
    const list = names.split('|'); const en = list.find((x) => /^[a-z]/i.test(x)); if (!en) continue;
    for (const x of list) if (/[\u0621-\u064a]/.test(x) && !color.has(normColor(x))) color.set(normColor(x), cap(en));
  }
  const one = (w: string): string | undefined => DATA_EN[w] ?? color.get(normColor(w)) ?? dict[w];
  const run = (s: string): string | undefined => {
    const whole = one(s); if (whole !== undefined) return whole;
    const t = TRIM.exec(s); if (t) { const a = run(t[1]), b = run(t[2]); if (a && b) return `${a} with ${b.toLowerCase()} trim`; }
    const j = AND.exec(s); if (j) { const a = run(j[1]), b = run(j[2]); if (a && b) return `${a} & ${b.toLowerCase()}`; }
    // the longest known names first, then a «غامق» / «فاتح» beside one
    const w = s.split(' '); const out: string[] = [];
    for (let i = 0; i < w.length;) {
      let n = Math.min(4, w.length - i); let hit: string | undefined;
      for (; n >= 1 && hit === undefined; n--) hit = one(w.slice(i, i + n).join(' ')) ?? (n === 1 ? PARTS[w[i]] : undefined);
      if (hit === undefined) return undefined;
      if (hit) out.push(hit); i += n + 1;
    }
    return out.join(' ');
  };
  return (s) => {
    let ok = true;
    const text = s.replace(/(\d{1,2}:\d{2}(?::\d{2})?)\s*([صم])(?![\u0621-\u064a])/g, (_, t: string, h: string) => `${t} ${h === 'ص' ? 'AM' : 'PM'}`)
      .replace(/[\u0621-\u0652]+(?:\s+[\u0621-\u0652]+)*/g, (ar) => { const en = run(ar.replace(/\s+/g, ' ')); if (en === undefined) ok = false; return en ?? ar; });
    return ok ? text : s;
  };
}
