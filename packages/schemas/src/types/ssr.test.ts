import { describe, expect, it } from 'vitest';

import {
  experienceBrands,
  loaderAnimations,
  loaderPresets,
  loaderSizeRange,
  loaderTypes,
} from './ssr.js';

describe('loaderPresets', () => {
  it('has a preset for upstream Logto and for every brand', () => {
    expect(Object.keys(loaderPresets)).toHaveLength(experienceBrands.length + 1);
    expect(Object.keys(loaderPresets)).toEqual(
      expect.arrayContaining(['upstream', ...experienceBrands])
    );
  });

  it.each(Object.entries(loaderPresets))(
    '%s has a valid setting for every loader type',
    (_, preset) => {
      expect(Object.keys(preset)).toHaveLength(loaderTypes.length);
      expect(Object.keys(preset)).toEqual(expect.arrayContaining([...loaderTypes]));

      for (const { animation, size } of Object.values(preset)) {
        expect(loaderAnimations).toContain(animation);
        expect(Number.isInteger(size)).toBe(true);
        expect(size).toBeGreaterThanOrEqual(loaderSizeRange.min);
        expect(size).toBeLessThanOrEqual(loaderSizeRange.max);
      }
    }
  );

  it('keeps the sizes that reproduce upstream and SnatcherSeal pixel for pixel', () => {
    expect(Object.values(loaderPresets.upstream).map(({ size }) => size)).toEqual([32, 32, 32]);
    expect(loaderPresets.snatcherseal.page.size).toBe(48);
    expect(loaderPresets.snatcherseal.section.size).toBe(48);
    expect(loaderPresets.snatcherseal.button.size).toBe(24);
  });
});
