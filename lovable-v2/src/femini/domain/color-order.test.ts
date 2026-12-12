import { describe, expect, it } from 'vitest';
import { colorCmp, colorRank, sortColors } from './constants';

describe('colour order', () => {
  it('black, red, grey, white, beige, then the rest as they were', () => {
    expect(sortColors(['ابيض', 'كحلي', 'بيج', 'احمر', 'روز', 'رمادي', 'اسود'])).toEqual(['اسود', 'احمر', 'رمادي', 'ابيض', 'بيج', 'كحلي', 'روز']);
  });
  it('spelling and codes', () => {
    expect(colorRank('أسود')).toBe(0); expect(colorRank(' ابيض ')).toBe(3); expect(colorRank('GRY')).toBe(2); expect(colorRank('beg')).toBe(4);
  });
  it('a mixed colour is not taken for its first word', () => {
    expect(colorRank('احمر تطعيم اسود')).toBe(5);
  });
  it('never changes the list it is given', () => {
    const xs = ['بيج', 'اسود']; sortColors(xs); expect(xs).toEqual(['بيج', 'اسود']);
    expect(['بيج', 'اسود'].sort(colorCmp)).toEqual(['اسود', 'بيج']);
  });
});
