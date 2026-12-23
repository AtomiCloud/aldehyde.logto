import {
  type LoaderForm,
  type LoadingScreenForm,
  emptyForm,
  formFromCustomData,
  customDataTextWithLoadingScreen,
  customDataWithStoredLoadingScreen,
  saveOrdinaryThenCustomData,
  normalizeBrand,
  resolvePreview,
  hasErrors,
  payloadFromForm,
  requestBody,
  validateForm,
} from './utils';

const src = 'https://cdn.example.com/spin.webp';

const parse = (text: string | undefined): Record<string, unknown> =>
  JSON.parse(text ?? '{}') as Record<string, unknown>;

const build = (
  brand: LoadingScreenForm['brand'],
  loaders: Partial<Record<'page' | 'section' | 'button', Partial<LoaderForm>>>
): LoadingScreenForm => {
  const base = emptyForm();

  return {
    brand,
    loaders: {
      page: { ...base.loaders.page, ...loaders.page },
      section: { ...base.loaders.section, ...loaders.section },
      button: { ...base.loaders.button, ...loaders.button },
    },
  };
};

describe('loading screen utils', () => {
  it('sends null when nothing is set', () => {
    expect(payloadFromForm(emptyForm())).toBeUndefined();
    expect(requestBody(emptyForm())).toEqual({ loadingScreen: null });
  });

  it('only contains the keys that are set', () => {
    const form = build('lazytax', { page: { size: '96' }, button: { animation: 'butterfly' } });

    expect(payloadFromForm(form)).toEqual({
      brand: 'lazytax',
      page: { size: 96 },
      button: { animation: 'butterfly' },
    });
  });

  it('writes upstream as an empty brand and omits the deployment default', () => {
    expect(payloadFromForm(build('upstream', {}))).toEqual({ brand: '' });
  });

  it('never includes other custom data in the request body', () => {
    const form = formFromCustomData({
      'cloud.atomi/last-applied': 'x',
      loadingScreen: { brand: 'snatcherseal' },
    });

    expect(requestBody(form)).toEqual({ loadingScreen: { brand: 'snatcherseal' } });
    expect(Object.keys(requestBody(form))).toEqual(['loadingScreen']);
  });

  it.each([
    undefined,
    null,
    'x',
    5,
    [],
    { loadingScreen: 'x' },
    { loadingScreen: [1] },
    { loadingScreen: null },
  ])('ignores garbage %j', (customData) => {
    expect(formFromCustomData(customData)).toEqual(emptyForm());
  });

  it('ignores bad pieces and keeps good ones', () => {
    const form = formFromCustomData({
      loadingScreen: {
        brand: 'nope',
        page: { animation: 'spin', size: 5, image: { src: 'http://insecure.example.com/a.png' } },
        section: { animation: 'wisp', size: 64.5 },
        button: { size: 24, image: { src, still: 'ftp://cdn.example.com/x.png' } },
      },
    });

    expect(form.brand).toBe('default');
    expect(form.loaders.page).toEqual(emptyForm().loaders.page);
    expect(form.loaders.section.animation).toBe('wisp');
    expect(form.loaders.section.size).toBe('');
    expect(form.loaders.button).toEqual({
      animation: 'image',
      fallback: '',
      size: '24',
      src,
      still: '',
    });
  });

  it('blocks an invalid picture URL and a bad size', () => {
    const form = build('default', {
      page: { animation: 'image', src: 'http://x.example.com/a.png' },
      section: { size: '300' },
      button: { animation: 'image', src, still: 'not a url' },
    });

    const errors = validateForm(form);

    expect(hasErrors(errors)).toBe(true);
    expect(errors.page.src).toBeDefined();
    expect(errors.section.size).toBeDefined();
    expect(errors.button.still).toBeDefined();
    expect(errors.button.src).toBeUndefined();
    expect(hasErrors(validateForm(emptyForm()))).toBe(false);
  });

  it('round trips', () => {
    const saved = {
      brand: '',
      page: { animation: 'seal', size: 48 },
      section: { image: { src, still: 'https://cdn.example.com/spin.png' }, size: 80 },
      button: { animation: 'butterfly' },
    };
    const form = formFromCustomData({ loadingScreen: saved });

    expect(hasErrors(validateForm(form))).toBe(false);
    expect(payloadFromForm(form)).toEqual(saved);
  });
});

describe('customDataTextWithLoadingScreen', () => {
  const value = { brand: 'lazytax' };

  it('adds the key last and keeps the others', () => {
    const text = customDataTextWithLoadingScreen('{"b":1,"a":{"x":2}}', value);

    expect(parse(text)).toEqual({ b: 1, a: { x: 2 }, loadingScreen: value });
    expect(Object.keys(parse(text))).toEqual(['b', 'a', 'loadingScreen']);
  });

  it('replaces an existing key in place', () => {
    const text = customDataTextWithLoadingScreen('{"loadingScreen":{"brand":""},"z":1}', value);

    expect(Object.keys(parse(text))).toEqual(['loadingScreen', 'z']);
    expect(parse(text)).toMatchObject({
      loadingScreen: value,
    });
  });

  it('removes the key on null and keeps the others', () => {
    const text = customDataTextWithLoadingScreen('{"a":1,"loadingScreen":{"brand":""}}');

    expect(parse(text)).toEqual({ a: 1 });
  });

  it('treats empty text as an empty object', () => {
    expect(JSON.parse(customDataTextWithLoadingScreen('', value) ?? '')).toEqual({
      loadingScreen: value,
    });
  });

  it.each(['not json', '[1]', '"x"', '5', 'null'])('ignores garbage %s', (text) => {
    expect(customDataTextWithLoadingScreen(text, value)).toBeUndefined();
  });
});

describe('brand names, read as core reads them', () => {
  it.each([
    ['lazytax', 'lazytax'],
    ['  LazyTax ', 'lazytax'],
    ['SNATCHERSEAL', 'snatcherseal'],
    ['', 'upstream'],
    ['   ', 'upstream'],
    ['nope', 'default'],
    [5, 'default'],
    [undefined, 'default'],
  ])('reads %j as %j', (raw, expected) => {
    expect(normalizeBrand(raw)).toBe(expected);
    expect(formFromCustomData({ loadingScreen: { brand: raw } }).brand).toBe(expected);
  });

  it('keeps a brand an API client wrote with spaces or capitals, on the next unrelated edit', () => {
    const form = formFromCustomData({ loadingScreen: { brand: ' LazyTax ', page: { size: 70 } } });

    expect(payloadFromForm(form)).toEqual({ brand: 'lazytax', page: { size: 70 } });
  });
});

describe('the preview shows what visitors really get', () => {
  it('uses the preset of the chosen brand, plus the app\u2019s own pieces', () => {
    const form = build('snatcherseal', { page: { size: '70' }, button: { animation: 'wisp' } });

    expect(resolvePreview('page', form)).toEqual({ animation: 'seal', size: 70 });
    expect(resolvePreview('button', form)).toEqual({ animation: 'wisp', size: 24 });
  });

  it('knows upstream\u2019s look when upstream is chosen', () => {
    expect(resolvePreview('page', build('upstream', {}))).toEqual({
      animation: 'upstream',
      size: 32,
    });
  });

  it('does NOT show upstream\u2019s look when the deployment decides', () => {
    expect(resolvePreview('page', emptyForm())).toEqual({});
    expect(resolvePreview('page', build('default', { page: { size: '80' } }))).toEqual({
      size: 80,
    });
    expect(resolvePreview('page', build('default', { page: { animation: 'wisp' } }))).toEqual({
      animation: 'wisp',
    });
  });

  it('carries the picture and its still, and the animation underneath', () => {
    const form = build('lazytax', {
      page: {
        animation: 'image',
        fallback: 'seal',
        size: '96',
        src,
        still: 'https://cdn.example.com/s.png',
      },
    });

    expect(resolvePreview('page', form)).toEqual({
      animation: 'seal',
      size: 96,
      src,
      still: 'https://cdn.example.com/s.png',
    });
  });

  it('ignores a picture address core would reject', () => {
    const form = build('lazytax', {
      page: { animation: 'image', src: 'http://insecure.example.com/a.png' },
    });

    expect(resolvePreview('page', form).src).toBeUndefined();
  });
});

describe('the settings form\u2019s custom data guard', () => {
  const loaded = { 'cloud.atomi/last-applied': { hash: 'a' }, loadingScreen: { brand: 'lazytax' } };

  it('takes the loadingScreen key into the baseline as stored, and leaves the rest', () => {
    expect(
      customDataWithStoredLoadingScreen(loaded, {
        ...loaded,
        loadingScreen: { brand: 'snatcherseal' },
      })
    ).toEqual({
      'cloud.atomi/last-applied': { hash: 'a' },
      loadingScreen: { brand: 'snatcherseal' },
    });
    expect(customDataWithStoredLoadingScreen(loaded, { 'cloud.atomi/last-applied': {} })).toEqual({
      'cloud.atomi/last-applied': { hash: 'a' },
    });
  });

  it('a reset stores null: the baseline keeps that null, so the next replace matches the database', () => {
    // The person edited the box (note), then reset the loading screen; the server stored `null`.
    const baseline = customDataWithStoredLoadingScreen(
      { ...loaded, loadingScreen: { brand: 'snatcherseal' } },
      { ...loaded, loadingScreen: null }
    );

    expect(baseline).toEqual({ ...loaded, loadingScreen: null });
  });

  describe('the order of the settings save', () => {
    const conflict = new Error('409');
    const isConflict = (error: unknown) => error === conflict;
    const app = { name: 'App', customData: { a: 1 } };

    it('saves nothing of the custom data when an ordinary setting is refused', async () => {
      const replace = jest.fn(async () => ({ a: 2 }));

      await expect(
        saveOrdinaryThenCustomData(
          async () => {
            throw new Error('invalid redirect URI');
          },
          replace,
          isConflict
        )
      ).rejects.toThrow('invalid redirect URI');
      expect(replace).not.toHaveBeenCalled();
    });

    it('returns the replaced custom data with the saved settings', async () => {
      expect(
        await saveOrdinaryThenCustomData(
          async () => app,
          async () => ({ a: 2 }),
          isConflict
        )
      ).toEqual({ status: 'saved', app: { name: 'App', customData: { a: 2 } } });
    });

    it('does not touch the custom data when the box was not edited', async () => {
      expect(await saveOrdinaryThenCustomData(async () => app, undefined, isConflict)).toEqual({
        status: 'saved',
        app,
      });
    });

    it('says the custom data was changed elsewhere, after the ordinary settings were saved', async () => {
      const saveOrdinary = jest.fn(async () => app);

      expect(
        await saveOrdinaryThenCustomData(
          saveOrdinary,
          async () => {
            throw conflict;
          },
          isConflict
        )
      ).toEqual({ status: 'custom-data-changed' });
      expect(saveOrdinary).toHaveBeenCalledTimes(1);
    });

    it('passes any other failure on', async () => {
      await expect(
        saveOrdinaryThenCustomData(
          async () => app,
          async () => {
            throw new Error('network');
          },
          isConflict
        )
      ).rejects.toThrow('network');
    });
  });
});
