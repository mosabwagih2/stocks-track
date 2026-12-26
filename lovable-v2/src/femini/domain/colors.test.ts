import { describe, expect, it } from 'vitest';
import seed from '../data/seed.json';
import { COLOR_NAMES, colorsOf, dotBackground, knownSpelling, UNKNOWN_DOT } from './colors';

const one = (n: string) => { const c = colorsOf(n); expect(c, n).toHaveLength(1); return c[0]; };
describe('a colour is known from its name', () => {
  it('every built-in colour, and the ones that had no dot', () => {
    for (const c of [...seed.colors.map((x) => x.ar), 'نبيتي', 'موف', 'ازرق', 'سماوي', 'لبني', 'كشمير', 'باندل خمس قطع']) expect(colorsOf(c).length, c).toBeGreaterThan(0);
    for (const n of COLOR_NAMES) expect(colorsOf(n).length, n).toBeGreaterThan(0);
  });
  it.each([
    ['احمر', ['أحمر', 'الأحمر', 'حمراء', 'Red', 'RED ', 'red color', 'لون احمر', 'احمر ساده']],
    ['نبيتي', ['نبيتى', 'Burgundy', 'burgandy', 'عنابي', 'نبيذي', 'Wine Red', 'Maroon']],
    ['زيتى', ['زيتي', 'Olive']], ['كحلي', ['Navy', 'navy blue', 'Dark Blue', 'ازرق غامق', 'كحلى']],
    ['بيبي بلو', ['لبني', 'baby blue', 'BabyBlue', 'بيبى بلو']], ['جنزاري', ['اخضر جنزاري', 'genzari']],
    ['بترولي', ['Petrol Blue', 'Teal', 'ازرق بترولي']], ['مستردة', ['مسترده', 'Mustard']], ['اوف وايت', ['أوف-وايت', 'Off White', 'off-white', 'OffWhite']],
    ['كافيه', ['كافية', 'Coffee', 'قهوي']], ['بينك', ['Pink', 'وردي', 'بمبي']],
  ])('%s in its other spellings', (a, others) => { for (const o of others) expect(one(o), o).toBe(one(a)); });
  it('a typing mistake is still read; another word is not', () => {
    expect(one('برتقاالي')).toBe(one('برتقالي')); expect(one('turqoise')).toBe(one('turquoise')); expect(one('فوشياء')).toBe(one('فوشيا'));
    for (const n of ['', ' ', 'كلام', 'موديل جديد', '123', 'xyz']) expect(colorsOf(n), n).toEqual([]);
    expect(dotBackground([])).toBe(UNKNOWN_DOT);
  });
  it.skipIf(process.env.FEMINI_TEST_LANG === 'en')('two colours are two halves, the first on the right; more are slices', () => {
    const [r, b, w, n] = ['احمر', 'اسود', 'ابيض', 'كحلي'].map(one);
    for (const x of ['احمر تطعيم اسود', 'أحمر مطعم أسود', 'Red with Black trim', 'احمر × اسود', 'احمر/اسود', 'احمر و اسود', 'احمر واسود', 'احمر - اسود', 'احمر اسود', 'Red & Black', 'احمر في اسود']) expect(colorsOf(x), x).toEqual([r, b]);
    expect(dotBackground([r, b])).toBe(`linear-gradient(to left, ${r} 50%, ${b} 50%)`);
    expect(colorsOf('ابيضxكحلي')).toEqual([w, n]);
    expect(colorsOf('احمر / اسود / ابيض')).toEqual([r, b, w]); expect(dotBackground([r, b, w])).toMatch(/^conic-gradient\(.* 0deg 120deg, .* 240deg 360deg\)$/);
    expect(colorsOf('اوف وايت تطعيم بيبي بلو')).toEqual([one('اوف وايت'), one('بيبي بلو')]);
  });
  it('dark and light move the colour itself', () => {
    const lum = (h: string) => [1, 3, 5].reduce((a, i) => a + parseInt(h.slice(i, i + 2), 16), 0);
    for (const c of ['موف', 'كشمير', 'بني', 'اخضر', 'رمادي', 'تركواز']) { expect(lum(one(`${c} غامق`)), c).toBeLessThan(lum(one(c))); expect(lum(one(`${c} فاتح`)), c).toBeGreaterThan(lum(one(c))); }
    expect(one('dark turquoise')).toBe(one('تركواز غامق'));
  });
  it('one colour is not kept twice under two spellings', () => {
    const known = ['احمر', 'زيتى', 'بيبي بلو'];
    expect([knownSpelling(' أحمر ', known), knownSpelling('زيتي', known), knownSpelling('بيبى  بلو', known), knownSpelling('Red', known), knownSpelling('نبيتي', known)]).toEqual(['احمر', 'زيتى', 'بيبي بلو', 'Red', 'نبيتي']);
  });
});
