import { describe, expect, it } from 'vitest';
import { cleanDecimal, SIZES, sortSizes } from './fields';

describe('the factory fields', () => {
  it('a decimal is kept as typed, from a dot on', () => {
    expect(['.', '.1', '0.0', '.0001', '1.2.3', '٫٥', 'a1-'].map(cleanDecimal)).toEqual(['.', '.1', '0.0', '.0001', '1.23', '.5', '1']);
  });
  it('sizes go in the list order, unknown ones last', () => {
    expect(sortSizes(['42', '2XL', 'S', 'L'], SIZES)).toEqual(['S', 'L', '2XL', '42']);
  });
});
