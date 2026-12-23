import { loaderPresets } from '@logto/schemas';

import { readExperienceLoaders } from './experience-loaders.js';

const { jest } = import.meta;

const read = (value: string | undefined, brand?: 'snatcherseal' | 'lazytax') => {
  const warn = jest.fn();
  const result = readExperienceLoaders({ ATOMI_EXPERIENCE_LOADERS: value }, brand, { warn });
  return { result, warn };
};

describe('readExperienceLoaders()', () => {
  describe('presets', () => {
    it.each([undefined, '', '   '])('keeps upstream Logto for %p without a brand', (value) => {
      const { result, warn } = read(value);
      expect(result).toBeUndefined();
      expect(warn).not.toHaveBeenCalled();
    });

    it.each(['snatcherseal', 'lazytax'] as const)('uses the %p preset', (brand) => {
      expect(read(undefined, brand).result).toEqual(loaderPresets[brand]);
      expect(read('  ', brand).result).toEqual(loaderPresets[brand]);
    });

    it('keeps SnatcherSeal as it looks today and sets LazyTax to Wisp and the butterfly', () => {
      expect(loaderPresets.snatcherseal).toEqual({
        page: { animation: 'seal', size: 48 },
        section: { animation: 'seal', size: 48 },
        button: { animation: 'seal', size: 24 },
      });
      expect(loaderPresets.lazytax).toEqual({
        page: { animation: 'wisp', size: 96 },
        section: { animation: 'wisp', size: 64 },
        button: { animation: 'butterfly', size: 24 },
      });
      expect(Object.values(loaderPresets.upstream).map(({ animation }) => animation)).toEqual([
        'upstream',
        'upstream',
        'upstream',
      ]);
    });
  });

  describe('overrides', () => {
    it('changes one key of one type and leaves the rest of the preset', () => {
      const { result, warn } = read('{"page":{"size":120}}', 'lazytax');
      expect(result).toEqual({
        ...loaderPresets.lazytax,
        page: { animation: 'wisp', size: 120 },
      });
      expect(warn).not.toHaveBeenCalled();
    });

    it('changes several types and keys at once', () => {
      const { result, warn } = read(
        '{"page":{"size":120},"button":{"animation":"seal","size":20}}',
        'lazytax'
      );
      expect(result).toEqual({
        page: { animation: 'wisp', size: 120 },
        section: { animation: 'wisp', size: 64 },
        button: { animation: 'seal', size: 20 },
      });
      expect(warn).not.toHaveBeenCalled();
    });

    it('works with no brand, on top of the upstream look', () => {
      const { result, warn } = read('{"button":{"animation":"butterfly","size":16}}');
      expect(result).toEqual({
        ...loaderPresets.upstream,
        button: { animation: 'butterfly', size: 16 },
      });
      expect(warn).not.toHaveBeenCalled();
    });

    it.each([12, 240])('accepts the size limit %p', (size) => {
      const { result, warn } = read(`{"section":{"size":${size}}}`);
      expect(result?.section.size).toBe(size);
      expect(warn).not.toHaveBeenCalled();
    });

    it('accepts every animation', () => {
      for (const animation of ['upstream', 'seal', 'wisp', 'butterfly']) {
        expect(
          read(`{"page":{"animation":"${animation}"}}`, 'lazytax').result?.page.animation
        ).toBe(animation);
      }
    });
  });

  describe('bad values', () => {
    it.each([
      ['bad JSON', '{"page":'],
      ['a list', '[{"page":{"size":50}}]'],
      ['a string', '"page"'],
      ['null', 'null'],
      ['a number', '12'],
    ])('falls back to the preset and warns once for %s', (_, value) => {
      const { result, warn } = read(value, 'lazytax');
      expect(result).toEqual(loaderPresets.lazytax);
      expect(warn).toHaveBeenCalledTimes(1);
    });

    it('stays on upstream Logto, with one warning, when nothing is usable and no brand is set', () => {
      const { result, warn } = read('{"page":{"animation":"nope"}}');
      expect(result).toBeUndefined();
      expect(warn).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['an unknown type', '{"popup":{"size":50}}'],
      ['a setting that is not an object', '{"page":"wisp"}'],
      ['an unknown animation', '{"page":{"animation":"confetti"}}'],
      ['an animation that is not text', '{"page":{"animation":3}}'],
      ['an unknown key', '{"page":{"colour":"red"}}'],
      ['a size under the range', '{"page":{"size":11}}'],
      ['a size over the range', '{"page":{"size":241}}'],
      ['a size that is not whole', '{"page":{"size":50.5}}'],
      ['a size that is text', '{"page":{"size":"50"}}'],
      ['a size of zero', '{"page":{"size":0}}'],
      ['a negative size', '{"page":{"size":-50}}'],
      ['a prototype key', '{"__proto__":{"size":50}}'],
    ])('ignores %s with one warning and keeps the preset', (_, value) => {
      const { result, warn } = read(value, 'snatcherseal');
      expect(result).toEqual(loaderPresets.snatcherseal);
      expect(warn).toHaveBeenCalledTimes(1);
    });

    it('keeps the valid pieces and warns once for all the bad ones', () => {
      const { result, warn } = read(
        '{"page":{"size":500,"animation":"seal"},"section":{"size":80},"popup":{},"button":{"animation":"x"}}',
        'lazytax'
      );
      expect(result).toEqual({
        page: { animation: 'seal', size: 96 },
        section: { animation: 'wisp', size: 80 },
        button: { animation: 'butterfly', size: 24 },
      });
      expect(warn).toHaveBeenCalledTimes(1);
    });

    it('never passes through anything but the checked animation and size', () => {
      const { result } = read(
        '{"page":{"size":50,"animation":"wisp","src":"https://evil.example/x.js"},"extra":{"a":1}}',
        'lazytax'
      );
      expect(JSON.stringify(result)).not.toContain('evil');
      expect(Object.keys(result ?? {})).toEqual(['page', 'section', 'button']);
    });

    it('shortens long values in its one warning', () => {
      const { warn } = read(`{"page":{"animation":"${'x'.repeat(5000)}"}}`);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]?.[0]).length).toBeLessThan(400);
    });
  });
});
