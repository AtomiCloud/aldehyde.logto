import { readExperienceBrand } from './experience-brand.js';

const { jest } = import.meta;

describe('readExperienceBrand()', () => {
  const warn = jest.fn();

  afterEach(() => {
    jest.clearAllMocks();
  });

  it.each([undefined, '', '  '])('uses the upstream look without a warning for %p', (value) => {
    expect(readExperienceBrand({ ATOMI_EXPERIENCE_BRAND: value }, { warn })).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([
    ['snatcherseal', 'snatcherseal'],
    [' SnatcherSeal ', 'snatcherseal'],
    ['lazytax', 'lazytax'],
    [' LazyTax ', 'lazytax'],
  ])('reads %p', (value, brand) => {
    expect(readExperienceBrand({ ATOMI_EXPERIENCE_BRAND: value }, { warn })).toBe(brand);
    expect(warn).not.toHaveBeenCalled();
  });

  it('warns and falls back to the upstream look for an unknown brand', () => {
    expect(readExperienceBrand({ ATOMI_EXPERIENCE_BRAND: 'nope' }, { warn })).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
