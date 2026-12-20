import { describe, expect, it } from 'vitest';
import { applyFac, emptyFac, type FacCmd, type FacState } from '@/femini/domain/factory';
import { facWorkbookRows, sheetToCmd } from './facExcel';

let n = 0;
const run = (f: FacState, cmd: FacCmd) => applyFac(f, cmd, { actor: 'مصعب', today: '2026-12-20', now: '2026-12-20T10:00:00.000Z', uid: (p) => `${p}${++n}` });

describe('the factory and Excel', () => {
  it('reads a sheet by its header names, in any order, skipping blank lines', () => {
    expect(sheetToCmd('mats', [['الوحدة', 'الاسم', 'مهلة التوريد (يوم)', 'السعر'], ['كيلو', 'قطن ميلتون', 10, ''], ['', '', '', ''], ['قطعة', 'كبس', '', 0.5]])).toEqual({
      k: 'matImport', rows: [{ name: 'قطن ميلتون', kind: undefined, unit: 'كيلو', cost: undefined, min: undefined, lead: 10, open: undefined }, { name: 'كبس', kind: undefined, unit: 'قطعة', cost: 0.5, min: undefined, lead: undefined, open: undefined }],
    });
    expect(sheetToCmd('models', [['الكود', 'الاسم', 'المقاسات', 'الألوان', 'السعر'], ['TR1', 'ترينج', 'M، L / XL', 'كحلي,أسود', 320]])).toEqual({
      k: 'modelImport', rows: [{ code: 'TR1', name: 'ترينج', sizes: ['M', 'L', 'XL'], colors: ['كحلي', 'أسود'], price: 320 }],
    });
    expect(() => sheetToCmd('mats', [['اسم الخامة', 'كمية']])).toThrow(/الاسم/);
  });

  it('the workbook: a sheet a subject; prices and money only with the money view', () => {
    let f = emptyFac();
    f = run(f, { k: 'mat', row: { name: 'قطن ميلتون', kind: 'fabric', unit: 'كيلو', cost: 180, lead: 5 }, open: 20 }).state;
    const names = (m: boolean) => facWorkbookRows(f, '2026-12-20', m).map((s) => s.name);
    expect(names(true)).toEqual(['الخامات', 'أوامر الشغل', 'لازم يتشرى', 'الموردين', 'العمال (30 يوم)', 'دفتر الحسابات', 'فلوس العملاء']);
    expect(names(false)).not.toContain('فلوس العملاء');
    const mats = facWorkbookRows(f, '2026-12-20', false)[0];
    expect([mats.head.includes('السعر'), mats.rows[0].slice(0, 4), mats.rows[0][8]]).toEqual([false, ['قطن ميلتون', 'قماش', 'كيلو', 20], 5]);
  });
});
