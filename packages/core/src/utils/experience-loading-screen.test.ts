import { loaderPresets } from '@logto/schemas';

import { readExperienceSettings } from './experience-apps.js';
import {
  applyLoadingScreen,
  checkLoadingScreen,
  createLoadingScreenSource,
  dropBlockedImages,
} from './experience-loading-screen.js';

const { jest } = import.meta;

const picture = {
  src: 'https://cdn.example.com/spin.webp',
  still: 'https://cdn.example.com/spin.png',
};

const apply = (
  value: unknown,
  look: Parameters<typeof applyLoadingScreen>[0] = {}
): ReturnType<typeof applyLoadingScreen> => {
  const { setting } = checkLoadingScreen(value);
  return applyLoadingScreen(look, setting);
};

describe('checkLoadingScreen()', () => {
  it.each([undefined, null])('treats %p as not set, silently', (value) => {
    expect(checkLoadingScreen(value)).toEqual({ problems: [] });
  });

  it.each(['text', 5, true, [1, 2]])('reports a non-object %p once and sets nothing', (value) => {
    const { setting, problems } = checkLoadingScreen(value);
    expect(setting).toBeUndefined();
    expect(problems).toHaveLength(1);
  });

  it('reads brand, sizes, animations and pictures', () => {
    const { setting, problems } = checkLoadingScreen({
      brand: ' LazyTax ',
      page: { animation: 'seal', size: 120, image: picture },
      button: { size: 20 },
    });

    expect(problems).toEqual([]);
    expect(setting).toEqual({
      brand: 'lazytax',
      overrides: {
        page: { animation: 'seal', size: 120, image: picture },
        button: { size: 20 },
      },
    });
  });

  it('keeps an empty brand as the upstream look and a missing brand as "no choice"', () => {
    expect(checkLoadingScreen({ brand: '' }).setting?.brand).toBe('');
    expect(checkLoadingScreen({}).setting?.brand).toBeUndefined();
  });

  it('skips only the bad pieces', () => {
    const { setting, problems } = checkLoadingScreen({
      brand: 'nope',
      page: {
        animation: 'spinny',
        size: 5000,
        image: { src: 'http://insecure.example.com/a.png' },
      },
      section: { size: 64 },
      sidebar: { size: 30 },
      // eslint-disable-next-line no-script-url
      button: { image: { src: picture.src, still: 'javascript:alert(1)' } },
      extra: 1,
    });

    expect(setting).toEqual({
      overrides: { page: {}, section: { size: 64 }, button: { image: { src: picture.src } } },
    });
    expect(problems.join('|')).toContain('brand: unknown brand "nope"');
    expect(problems.join('|')).toContain('page.animation');
    expect(problems.join('|')).toContain('page.size');
    expect(problems.join('|')).toContain('page.image.src');
    expect(problems.join('|')).toContain('button.image.still');
    expect(problems.join('|')).toContain('unknown loader type "sidebar"');
    expect(problems.join('|')).toContain('unknown loader type "extra"');
  });

  it('only copies checked values: unknown keys and values never reach the result', () => {
    const { setting } = checkLoadingScreen({
      page: { size: 50, secret: 'hunter2', image: { src: picture.src, token: 'hunter2' } },
    });

    expect(JSON.stringify(setting)).not.toContain('hunter2');
  });

  it('normalises the picture URL', () => {
    expect(
      checkLoadingScreen({ page: { image: { src: '  https://cdn.example.com/a.png  ' } } }).setting
        ?.overrides.page?.image?.src
    ).toBe('https://cdn.example.com/a.png');
  });

  it('does not accept a picture without a string src, or an unknown picture key', () => {
    expect(
      checkLoadingScreen({ page: { image: { still: picture.still } } }).setting?.overrides.page
    ).toEqual({});
    expect(
      checkLoadingScreen({ page: { image: 'https://cdn.example.com/a.png' } }).problems
    ).toHaveLength(1);
    expect(
      checkLoadingScreen({ page: { image: { src: picture.src, onload: 'x()' } } }).problems
    ).toHaveLength(1);
  });
});

describe('applyLoadingScreen()', () => {
  it('leaves the look alone when the app sets nothing', () => {
    const look = { brand: 'snatcherseal' as const, loaders: loaderPresets.snatcherseal };
    expect(apply(undefined, look)).toBe(look);
    expect(apply({}, look)).toBe(look);
    expect(apply({ page: 'bad' }, look)).toBe(look);
  });

  it('gives an app its own brand and pieces on top of that brand alone', () => {
    const look = {
      brand: 'snatcherseal' as const,
      loaders: { ...loaderPresets.snatcherseal, page: { animation: 'seal' as const, size: 99 } },
    };

    expect(apply({ brand: 'lazytax', page: { size: 120 } }, look)).toEqual({
      brand: 'lazytax',
      loaders: { ...loaderPresets.lazytax, page: { animation: 'wisp', size: 120 } },
    });
  });

  it('keeps the deployment look for an app that only sets pieces', () => {
    const look = {
      brand: 'snatcherseal' as const,
      loaders: { ...loaderPresets.snatcherseal, page: { animation: 'seal' as const, size: 99 } },
    };

    expect(apply({ button: { size: 30 } }, look)).toEqual({
      brand: 'snatcherseal',
      loaders: { ...look.loaders, button: { animation: 'seal', size: 30 } },
    });
  });

  it('puts the app on top of its ATOMI_EXPERIENCE_APPS entry, and that on top of the deployment', () => {
    const settings = readExperienceSettings(
      {
        ATOMI_EXPERIENCE_BRAND: 'snatcherseal',
        ATOMI_EXPERIENCE_APPS: JSON.stringify({
          a1: { brand: 'lazytax', loaders: { page: { size: 120 } } },
        }),
      },
      { warn: jest.fn() }
    );
    const envApp = settings.apps?.get('a1');

    // App setting beats the env app entry, piece by piece
    expect(apply({ page: { size: 77 } }, envApp)).toEqual({
      brand: 'lazytax',
      loaders: { ...loaderPresets.lazytax, page: { animation: 'wisp', size: 77 } },
    });
    // A piece the app leaves out comes from the env app entry (page 120), not the deployment default
    expect(apply({ section: { size: 70 } }, envApp)).toMatchObject({
      brand: 'lazytax',
      loaders: { page: { animation: 'wisp', size: 120 }, section: { animation: 'wisp', size: 70 } },
    });
    // An app without an entry falls to the deployment default
    expect(apply({ page: { size: 77 } }, settings)).toMatchObject({
      brand: 'snatcherseal',
      loaders: { page: { animation: 'seal', size: 77 } },
    });
    // And with nothing set anywhere, to upstream Logto's own look
    expect(apply({ page: { size: 77 } })).toEqual({
      loaders: { ...loaderPresets.upstream, page: { animation: 'upstream', size: 77 } },
    });
  });

  it('gives the upstream look for an empty brand, even on a branded deployment', () => {
    const look = { brand: 'snatcherseal' as const, loaders: loaderPresets.snatcherseal };
    expect(apply({ brand: '' }, look)).toEqual({});
    expect(apply({ brand: '', page: { size: 50 } }, look)).toEqual({
      loaders: { ...loaderPresets.upstream, page: { animation: 'upstream', size: 50 } },
    });
  });

  it('keeps the animation underneath a picture, as its fallback drawing', () => {
    const look = { brand: 'lazytax' as const, loaders: loaderPresets.lazytax };

    expect(apply({ page: { image: picture } }, look).loaders?.page).toEqual({
      animation: 'wisp',
      size: 96,
      image: picture,
    });
    expect(
      apply({ page: { animation: 'seal', size: 50, image: picture } }, look).loaders?.page
    ).toEqual({
      animation: 'seal',
      size: 50,
      image: picture,
    });
  });

  it('lets an app that has a brand drop the picture of nobody: presets never carry one', () => {
    expect(apply({ brand: 'lazytax' }).loaders?.page).toEqual({ animation: 'wisp', size: 96 });
  });

  it('falls back to the next layer when the brand is unknown', () => {
    const look = { brand: 'snatcherseal' as const, loaders: loaderPresets.snatcherseal };
    expect(apply({ brand: 'nope', button: { size: 30 } }, look)).toMatchObject({
      brand: 'snatcherseal',
      loaders: { button: { animation: 'seal', size: 30 } },
    });
  });
});

describe('dropBlockedImages()', () => {
  const look = {
    brand: 'lazytax' as const,
    loaders: {
      ...loaderPresets.lazytax,
      page: { animation: 'wisp' as const, size: 96, image: picture },
    },
  };

  it('keeps pictures the page allows, and never calls back', () => {
    const onBlocked = jest.fn();
    expect(dropBlockedImages(look, "img-src 'self' data: https:", onBlocked)).toEqual(look);
    expect(dropBlockedImages(look, undefined, onBlocked)).toEqual(look);
    expect(onBlocked).not.toHaveBeenCalled();
  });

  it('drops a picture the page would block, keeps its animation, and says so', () => {
    const onBlocked = jest.fn();
    expect(dropBlockedImages(look, "img-src 'self' data:", onBlocked).loaders?.page).toEqual({
      animation: 'wisp',
      size: 96,
    });
    expect(onBlocked).toHaveBeenCalledWith('page', picture.src);
  });

  it('drops only a blocked still', () => {
    const onBlocked = jest.fn();
    const policy = 'img-src https://cdn.example.com/spin.webp';
    // The still is on the same host, so a host-wide policy for another host drops both
    expect(dropBlockedImages(look, policy, onBlocked).loaders?.page.image).toEqual({
      src: picture.src,
      still: picture.still,
    });
    expect(
      dropBlockedImages(
        look,
        'img-src https://cdn.example.com/spin.webp https://other.example.com',
        onBlocked
      ).loaders?.page.image?.src
    ).toBe(picture.src);
  });

  it('returns looks without pictures untouched', () => {
    const plain = { brand: 'lazytax' as const, loaders: loaderPresets.lazytax };
    expect(dropBlockedImages(plain, "img-src 'none'", jest.fn())).toBe(plain);
    expect(dropBlockedImages({}, "img-src 'none'", jest.fn())).toEqual({});
  });
});

describe('createLoadingScreenSource()', () => {
  const warn = jest.fn();

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('reads nothing without an app id', async () => {
    const read = jest.fn();
    expect(await createLoadingScreenSource(read, { warn })()).toBeUndefined();
    expect(await createLoadingScreenSource(read, { warn })('')).toBeUndefined();
    expect(read).not.toHaveBeenCalled();
  });

  it('gives the default for an unknown app or one without a setting, silently', async () => {
    const source = createLoadingScreenSource(async () => null, { warn });
    expect(await source('missing_app')).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });

  it('reads the setting fresh on every call, so a change shows on the next load', async () => {
    const read = jest
      .fn()
      .mockResolvedValueOnce({ page: { size: 50 } })
      .mockResolvedValueOnce({ page: { size: 60 } });
    const source = createLoadingScreenSource(read, { warn });
    const first = await source('app');
    const second = await source('app');
    expect(first?.overrides.page?.size).toBe(50);
    expect(second?.overrides.page?.size).toBe(60);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('logs ONE warning for a bad value however many pages are loaded', async () => {
    const source = createLoadingScreenSource(
      async () => ({ page: { size: 5000 }, button: { size: 30 } }),
      { warn },
      Date.now,
      { maxInFlight: 100 }
    );

    const settings = await Promise.all(Array.from({ length: 20 }, async () => source('app_bad')));

    expect(settings.every((setting) => setting?.overrides.button?.size === 30)).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain('app_bad');
    expect(String(warn.mock.calls[0]?.[0])).toContain('page.size');
  });

  it('warns again when the problem changes, and again after it was fixed and broke anew', async () => {
    const values: unknown[] = [
      { page: { size: 1 } },
      { page: { size: 1 } },
      { page: { size: 2 } },
      { page: { size: 50 } },
      { page: { size: 1 } },
    ];
    // eslint-disable-next-line @silverhand/fp/no-mutating-methods
    const source = createLoadingScreenSource(async () => values.shift(), { warn });

    await source('app');
    await source('app');
    expect(warn).toHaveBeenCalledTimes(1); // Same problem: no second line
    await source('app');
    expect(warn).toHaveBeenCalledTimes(2); // The problem changed (size 2): say it
    await source('app'); // Fixed
    await source('app');
    expect(warn).toHaveBeenCalledTimes(3); // Broke anew after the fix: say it again
  });

  it('keeps one warning per app', async () => {
    const source = createLoadingScreenSource(async () => ({ page: { size: 1 } }), { warn });
    await source('a');
    await source('b');
    await source('a');
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('bounds what it remembers: the oldest app is forgotten first, not everything', async () => {
    const source = createLoadingScreenSource(async () => ({ page: { size: 1 } }), { warn });
    for (const index of Array.from({ length: 501 }, (_, key) => key)) {
      // eslint-disable-next-line no-await-in-loop
      await source(`app_${index}`);
    }
    expect(warn).toHaveBeenCalledTimes(501);
    await source('app_500'); // Remembered: silent
    expect(warn).toHaveBeenCalledTimes(501);
    await source('app_0'); // Forgotten: says it again
    expect(warn).toHaveBeenCalledTimes(502);
  });

  it('bounds the length of one warning however many things are wrong', async () => {
    const wrong = Object.fromEntries(Array.from({ length: 200 }, (_, index) => [`key${index}`, 1]));
    const source = createLoadingScreenSource(async () => ({ page: wrong }), { warn });
    await source('app_wide');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0]).length).toBeLessThan(900);
    expect(String(warn.mock.calls[0]?.[0])).toContain('more');
  });

  it('never throws on a failed read and logs it at most once a minute', async () => {
    // eslint-disable-next-line @silverhand/fp/no-let
    let time = 0;
    const source = createLoadingScreenSource(
      async () => {
        throw new Error('db down');
      },
      { warn },
      () => time
    );

    expect(await source('app')).toBeUndefined();
    expect(await source('app')).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    // eslint-disable-next-line @silverhand/fp/no-mutation
    time = 61_000;
    await source('app');
    expect(warn).toHaveBeenCalledTimes(2);
    expect(String(warn.mock.calls[0]?.[0])).not.toContain('db down');
  });
});
