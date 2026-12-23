import { loaderPresets } from '@logto/schemas';

import { readExperienceApps, readExperienceSettings } from './experience-apps.js';

const { jest } = import.meta;

describe('readExperienceApps()', () => {
  const warn = jest.fn();
  const read = (apps: string | undefined, env: Record<string, string> = {}) => {
    const settings = readExperienceSettings({ ...env, ATOMI_EXPERIENCE_APPS: apps }, { warn });
    return settings.apps ?? new Map();
  };

  afterEach(() => {
    jest.clearAllMocks();
  });

  it.each([undefined, '', '  '])('has no apps for %p, without a warning', (value) => {
    expect(read(value).size).toBe(0);
    expect(warn).not.toHaveBeenCalled();
  });

  it('gives a mapped app its own brand preset and loaders', () => {
    const apps = read(
      JSON.stringify({ a1: { brand: 'lazytax', loaders: { page: { size: 120 } } } }),
      { ATOMI_EXPERIENCE_BRAND: 'snatcherseal' }
    );

    expect(apps.get('a1')).toEqual({
      brand: 'lazytax',
      loaders: { ...loaderPresets.lazytax, page: { animation: 'wisp', size: 120 } },
    });
    expect(apps.has('a2')).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });

  it('does not apply the default loader overrides to an app with its own brand', () => {
    const apps = read(JSON.stringify({ a1: { brand: 'lazytax' } }), {
      ATOMI_EXPERIENCE_LOADERS: '{"page":{"size":200}}',
    });

    expect(apps.get('a1')?.loaders).toEqual(loaderPresets.lazytax);
  });

  it('lets an app with only loaders keep the default brand and overrides', () => {
    const apps = read(JSON.stringify({ a1: { loaders: { button: { size: 30 } } } }), {
      ATOMI_EXPERIENCE_BRAND: 'lazytax',
      ATOMI_EXPERIENCE_LOADERS: '{"page":{"size":200}}',
    });

    expect(apps.get('a1')).toEqual({
      brand: 'lazytax',
      loaders: {
        page: { animation: 'wisp', size: 200 },
        section: { animation: 'wisp', size: 64 },
        button: { animation: 'butterfly', size: 30 },
      },
    });
  });

  it('works with no deployment brand, on top of the upstream look', () => {
    const apps = read(
      JSON.stringify({ a1: { loaders: { page: { animation: 'seal', size: 50 } } } })
    );

    expect(apps.get('a1')).toEqual({
      brand: undefined,
      loaders: { ...loaderPresets.upstream, page: { animation: 'seal', size: 50 } },
    });
  });

  it.each(['', '  ', ' LazyTax '])('reads the brand %p like the deployment brand', (brand) => {
    const apps = read(JSON.stringify({ a1: { brand } }), {
      ATOMI_EXPERIENCE_BRAND: 'snatcherseal',
    });

    expect(apps.get('a1')?.brand).toBe(brand.trim() ? 'lazytax' : undefined);
    expect(warn).not.toHaveBeenCalled();
  });

  it('draws the upstream look for an unknown brand, with one warning', () => {
    const apps = read(JSON.stringify({ a1: { brand: 'nope' }, a2: { brand: 7 } }), {
      ATOMI_EXPERIENCE_BRAND: 'snatcherseal',
    });

    expect(apps.get('a1')).toEqual({ brand: undefined, loaders: undefined });
    expect(apps.get('a2')).toEqual({ brand: undefined, loaders: undefined });
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('keeps the valid pieces and warns once for all the bad ones', () => {
    const apps = read(
      JSON.stringify({
        a1: { brand: 'lazytax', loaders: { page: { size: 999 }, section: { size: 70 } } },
        a2: 'lazytax',
        a3: { colour: 'red' },
      }),
      { ATOMI_EXPERIENCE_BRAND: 'snatcherseal' }
    );

    expect(apps.get('a1')?.loaders).toEqual({
      ...loaderPresets.lazytax,
      section: { animation: 'wisp', size: 70 },
    });
    expect(apps.get('a2')).toEqual({ brand: 'snatcherseal', loaders: loaderPresets.snatcherseal });
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it.each(['{"a1":', '[{"brand":"lazytax"}]', '"a1"', 'null', '7'])(
    'ignores the whole map for %p with one warning',
    (value) => {
      expect(read(value, { ATOMI_EXPERIENCE_BRAND: 'lazytax' }).size).toBe(0);
      expect(warn).toHaveBeenCalledTimes(1);
    }
  );

  it('never passes unchecked text through', () => {
    const apps = read(
      JSON.stringify({
        a1: {
          brand: 'lazytax',
          src: 'https://evil.example/x.js',
          loaders: { page: { size: 50, x: 1 } },
        },
      })
    );

    expect(JSON.stringify([...apps])).not.toContain('evil');
  });

  it('survives an application id that is a prototype key', () => {
    const apps = read('{"__proto__":{"brand":"lazytax"},"constructor":{"brand":"lazytax"}}');

    expect(apps.get('toString')).toBeUndefined();
    expect(apps.get('constructor')?.brand).toBe('lazytax');
  });
});

describe('readExperienceApps() on its own', () => {
  it('reads the same map as readExperienceSettings()', () => {
    const warn = jest.fn();
    const env = { ATOMI_EXPERIENCE_APPS: '{"a1":{"brand":"lazytax"}}' };

    expect(readExperienceApps(env, undefined, { warn }).get('a1')?.brand).toBe('lazytax');
  });
});
