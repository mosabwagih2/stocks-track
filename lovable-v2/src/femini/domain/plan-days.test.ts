import { describe, expect, it } from 'vitest';
import { days } from '@/femini/components/PlanCard';

describe('plan days typed in the card', () => {
  it('reads Arabic-Indic and Persian digits like Latin ones', () => {
    expect(days('٧')).toBe(7); expect(days('١٤')).toBe(14); expect(days('۳۰')).toBe(30); expect(days(' 7 ')).toBe(7);
  });
  it('refuses what is not a whole number of days in range', () => {
    for (const v of ['', '0', '٠', '7.5', '-3', 'abc', '366', '1000']) expect(days(v)).toBeNull();
    expect(days('365')).toBe(365);
  });
});
