import { describe, expect, it } from 'vitest';
import { toLatinDigits } from './digits';

describe('digits', () => {
  it('Arabic and Persian digits become English, the rest stays', () => {
    expect(toLatinDigits('١٦')).toBe('16');
    expect(toLatinDigits('۰۱۲۳۴۵۶۷۸۹')).toBe('0123456789');
    expect(toLatinDigits('٣٫٥ و ١٬٢٠٠')).toBe('3.5 و 1,200');
    expect(toLatinDigits('BR1 أحمر 12')).toBe('BR1 أحمر 12');
  });
});
