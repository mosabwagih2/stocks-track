import { describe, expect, it } from 'vitest';
import { readTemplate, templateRows, TEMPLATE_HEAD } from './deliveryTemplate';

const sk = (id: string, model: string, color: string, size: string) => ({ id, model, color, size, minAlert: 0 });
const skus = [sk('BR1-RED-M', 'BR1', 'أحمر', 'M'), sk('BR1-RED-S', 'BR1', 'أحمر', 'S'), sk('PAN3-BLK-L', 'PAN3', 'أسود', 'L'), sk('SH2-BLK-L', 'SH2', 'أسود', 'L')];

describe('the factory delivery template', () => {
  it('has a row for every variant of the chosen lines, sizes in order', () => {
    expect(templateRows(skus, ['برا'], ['S', 'M', 'L'])).toEqual([['BR1-RED-S', 'BR1', 'أحمر', 'S'], ['BR1-RED-M', 'BR1', 'أحمر', 'M']]);
    expect(templateRows(skus, ['برا', 'بانتي', 'شورت', 'موديلات أخرى'], ['S', 'M', 'L'])).toHaveLength(4);
  });
  it('reads back only the filled rows, Arabic digits included', () => {
    const aoa = [['توريد'], [], [...TEMPLATE_HEAD], ['BR1-RED-S', 'BR1', 'أحمر', 'S', '١٦'], ['BR1-RED-M', 'BR1', 'أحمر', 'M', ''], ['PAN3-BLK-L', '', '', '', 12], ['BR1-RED-S', '', '', '', 4], ['XX-1', '', '', '', 3], ['SH2-BLK-L', '', '', '', '2.5'], ['SH2-BLK-L', '', '', '', 0]];
    const r = readTemplate(aoa, new Set(skus.map((k) => k.id)));
    expect(r.lines).toEqual([{ sku: 'BR1-RED-S', q: 20 }, { sku: 'PAN3-BLK-L', q: 12 }]);
    expect(r.unknown).toEqual(['XX-1']);
    expect(r.bad).toEqual(['SH2-BLK-L: «2.5»']);
  });
  it('a sheet that is not the template says so', () => {
    expect(readTemplate([['a', 'b']], new Set()).noHead).toBe(true);
  });
});
