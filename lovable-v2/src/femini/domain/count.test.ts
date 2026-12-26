import { describe, expect, it } from 'vitest';
import { countOrder } from './count';

describe('the order of a count', () => {
  const k = (color: string, size: string, model = 'M1') => ({ model, color, size });
  it('a colour with all its sizes, then the next colour', () => {
    const by = [k('ابيض', 'M'), k('نبيتي', 'M'), k('اسود', 'M'), k('كحلي', 'M'), k('ابيض', '3XL'), k('نبيتي', 'S'), k('اسود', '3XL'), k('كحلي', 'S'), k('اسود', 'S'), k('ابيض', 'FREE')];
    expect(countOrder(by, ['M1'], ['S', 'M', 'L', '3XL']).map((x) => `${x.color} ${x.size}`)).toEqual(['اسود S', 'اسود M', 'اسود 3XL', 'ابيض M', 'ابيض 3XL', 'ابيض FREE', 'نبيتي S', 'نبيتي M', 'كحلي S', 'كحلي M']);
  });
  it('models apart, in their own order, when several are counted together', () => {
    expect(countOrder([k('احمر', 'S', 'B'), k('اسود', 'S', 'A'), k('اسود', 'S', 'B')], ['B', 'A'], ['S']).map((x) => x.model + x.color)).toEqual(['Bاسود', 'Bاحمر', 'Aاسود']);
  });
});
