import {
  type LoaderForm,
  type LoadingScreenForm,
  emptyForm,
  formFromCustomData,
  customDataTextWithLoadingScreen,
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
