import { describe, expect, it } from 'vitest';
import { sizeOptions } from './fields';

describe('the sizes list', () => {
  it('has one free size, however it was written elsewhere, and no XS unless a model has it', () => {
    const all = sizeOptions([], ['FREE SIZE', 'فري سايز', 'M']);
    expect(all.filter((z) => /free|فري/i.test(z))).toEqual(['Free Size']); expect(all).not.toContain('XS');
    expect(sizeOptions(['XS'])).toContain('XS');
  });
  it('a model that has an older spelling keeps it, so its orders still match', () => { expect(sizeOptions(['فري سايز'], ['FREE SIZE']).filter((z) => /free|فري/i.test(z))).toEqual(['فري سايز']); });
});
