/* eslint-disable max-lines -- one scenario file per behaviour; the lines are the scenarios */
import { Theme, ssrPlaceholder } from '@logto/schemas';
import { GlobalValues } from '@logto/shared';
import { createMockUtils } from '@logto/shared/esm';
import { noop } from '@silverhand/essentials';
import { createMockPool, createMockQueryResult } from '@silverhand/slonik';
import type Koa from 'koa';

import { mockSignInExperience } from '#src/__mocks__/sign-in-experience.js';
import type Queries from '#src/tenants/Queries.js';
import { MockTenant } from '#src/test-utils/tenant.js';
import { readExperienceSettings } from '#src/utils/experience-apps.js';
import { createLoadingScreenSource } from '#src/utils/experience-loading-screen.js';
import { createContextWithRouteParameters } from '#src/utils/test-utils.js';

const { jest } = import.meta;
const { mockEsmWithActual } = createMockUtils(jest);

await mockEsmWithActual('#src/env-set/index.js', () => ({
  EnvSet: {
    get values() {
      return new GlobalValues();
    },
  },
  AdminApps: { Console: 'console', Welcome: 'welcome' },
  UserApps: { AccountCenter: 'account' },
  getTenantEndpoint: () => new URL('https://tenant.example.com'),
}));

const { default: koaExperienceSsr } = await import('./koa-experience-ssr.js');
const { koaExperienceSecurityHeaders } = await import('./koa-security-headers.js');
const { default: koaAccountCenterSsr } = await import('./koa-account-center-ssr.js');
const { createLoadingScreenQueries } = await import('#src/queries/loading-screen.js');

const koaNoop = noop as unknown as Koa.Next;

const readSsrData = (body: string): Record<string, unknown> => {
  const serialized = /Object\.freeze\((?<json>[\S\s]+)\);/.exec(body)?.groups?.json;
  return JSON.parse(serialized!) as Record<string, unknown>;
};

const picture = {
  src: 'https://cdn.example.com/spin.webp',
  still: 'https://cdn.example.com/spin.png',
};

const headerQueries = () =>
  ({
    signInExperiences: {
      findDefaultSignInExperience: jest.fn(async () => ({
        customUiAssets: null,
        customUiCsp: {},
        crossOriginOpenerPolicy: 'unsafe-none',
        captchaPolicy: { enabled: false },
      })),
    },
    captchaProviders: {
      findCapEndpoint: jest.fn(async () => null),
      findCaptchaProviderType: jest.fn(async () => null),
    },
  }) as unknown as Queries;

describe('the loading screen of an app (customData.loadingScreen) on the sign-in page', () => {
  const warn = jest.fn();
  const next = jest.fn().mockReturnValue(Promise.resolve());
  const tenant = new MockTenant(
    undefined,
    { customPhrases: { findAllCustomLanguageTags: jest.fn().mockResolvedValue([]) } },
    undefined,
    {
      signInExperiences: {
        getFullSignInExperience: jest.fn().mockResolvedValue(mockSignInExperience),
      },
      phrases: { getPhrases: jest.fn().mockResolvedValue({ foo: 'bar' }) },
    }
  );
  const baseCtx = Object.freeze({
    ...createContextWithRouteParameters({ method: 'GET', url: '/' }),
    query: {},
    set: jest.fn(),
  });
  const ctxFor = (cookie: string) => ({
    ...baseCtx,
    path: '/',
    body: `<script>const logtoSsr=${ssrPlaceholder};</script>`,
    cookies: { ...baseCtx.cookies, get: jest.fn().mockReturnValue(cookie) },
  });

  /** Runs one page load for the app; `stored` is what the app's custom data holds, by app id. */
  const load = async (
    appId: string | undefined,
    stored: Record<string, unknown>,
    env: Record<string, string> = {}
  ) => {
    const read = jest.fn(async (id: string) => stored[id]);
    const ctx = ctxFor(JSON.stringify(appId ? { appId } : {}));
    await koaExperienceSsr(
      tenant.libraries,
      tenant.queries,
      readExperienceSettings(env, { warn }),
      createLoadingScreenSource(read, { warn })
    )(ctx, next);

    return { data: readSsrData(ctx.body), read, body: ctx.body };
  };

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('draws the app’s own brand, size and animation', async () => {
    const { data } = await load('app_a', {
      app_a: { brand: 'lazytax', page: { size: 120 }, button: { animation: 'seal', size: 20 } },
    });

    expect(data).toMatchObject({
      brand: 'lazytax',
      loaders: {
        page: { animation: 'wisp', size: 120 },
        section: { animation: 'wisp', size: 64 },
        button: { animation: 'seal', size: 20 },
      },
    });
  });

  it('shows two apps with two different looks at the same time', async () => {
    const stored = {
      app_a: { brand: 'lazytax' },
      app_b: { brand: 'snatcherseal', page: { size: 70 } },
    };
    const [first, second, other] = await Promise.all([
      load('app_a', stored),
      load('app_b', stored),
      load('app_c', stored),
    ]);

    expect(first.data).toMatchObject({
      brand: 'lazytax',
      loaders: { page: { animation: 'wisp' } },
    });
    expect(second.data).toMatchObject({
      brand: 'snatcherseal',
      loaders: { page: { animation: 'seal', size: 70 } },
    });
    expect(other.data).not.toHaveProperty('loaders');
  });

  it('reads the setting on every page load, so a change shows at once with no restart', async () => {
    const stored: Record<string, unknown> = { app_a: { page: { size: 50 } } };
    const read = jest.fn(async (id: string) => stored[id]);
    const run = async () => {
      const ctx = ctxFor(JSON.stringify({ appId: 'app_a' }));
      await koaExperienceSsr(
        tenant.libraries,
        tenant.queries,
        readExperienceSettings({}, { warn }),
        createLoadingScreenSource(read, { warn })
      )(ctx, next);
      return readSsrData(ctx.body);
    };

    expect(await run()).toMatchObject({ loaders: { page: { size: 50 } } });
    // eslint-disable-next-line @silverhand/fp/no-mutation
    stored.app_a = { page: { size: 90 } };
    expect(await run()).toMatchObject({ loaders: { page: { size: 90 } } });
    // eslint-disable-next-line @silverhand/fp/no-mutation
    stored.app_a = null;
    expect(await run()).not.toHaveProperty('loaders');
  });

  it('gives the default to an unknown or missing app id, and never reads without one', async () => {
    const env = { ATOMI_EXPERIENCE_BRAND: 'snatcherseal' };
    const unknown = await load('app_does_not_exist', { app_a: { brand: 'lazytax' } }, env);
    expect(unknown.data).toMatchObject({
      brand: 'snatcherseal',
      loaders: { page: { animation: 'seal' } },
    });

    const none = await load(undefined, { app_a: { brand: 'lazytax' } }, env);
    expect(none.data).toMatchObject({ brand: 'snatcherseal' });
    expect(none.read).not.toHaveBeenCalled();
  });

  it('puts the app setting above ATOMI_EXPERIENCE_APPS, which stays above the deployment default', async () => {
    const env = {
      ATOMI_EXPERIENCE_BRAND: 'snatcherseal',
      ATOMI_EXPERIENCE_APPS: JSON.stringify({
        app_a: { brand: 'lazytax', loaders: { page: { size: 120 }, section: { size: 70 } } },
        app_b: { brand: 'lazytax' },
      }),
    };
    const stored = { app_a: { page: { size: 77 } } };

    const withOwn = await load('app_a', stored, env);
    expect(withOwn.data).toMatchObject({
      brand: 'lazytax',
      loaders: { page: { animation: 'wisp', size: 77 }, section: { animation: 'wisp', size: 70 } },
    });
    // No stored setting: the env app entry applies as before
    const withEntry = await load('app_b', stored, env);
    expect(withEntry.data).toMatchObject({ brand: 'lazytax', loaders: { page: { size: 96 } } });
    // No entry at all: the deployment default
    const withNothing = await load('app_c', stored, env);
    expect(withNothing.data).toMatchObject({ brand: 'snatcherseal' });
  });

  it('sends only the checked loader values: nothing else from customData reaches the page', async () => {
    const { body, data } = await load('app_a', {
      app_a: {
        brand: 'lazytax',
        'cloud.atomi/last-applied': 'ledger-secret',
        page: {
          size: 50,
          note: 'private-note',
          image: { src: picture.src, apiKey: 'private-key' },
        },
        notes: 'private-notes',
      },
    });

    expect(body).not.toContain('ledger-secret');
    expect(body).not.toContain('private-note');
    expect(body).not.toContain('private-key');
    expect(data.loaders).toEqual({
      page: { animation: 'wisp', size: 50, image: { src: picture.src } },
      section: { animation: 'wisp', size: 64 },
      button: { animation: 'butterfly', size: 24 },
    });
  });

  it('carries the app’s own picture, in JSON only, never in a style or markup', async () => {
    const { body, data } = await load('app_a', { app_a: { page: { image: picture } } });

    expect(data.loaders).toMatchObject({ page: { image: picture } });
    expect(body.split(picture.src)).toHaveLength(2); // Exactly once, inside the data
    expect(body).not.toMatch(/<style[^>]*>[^<]*cdn\.example\.com/);
    expect(body).not.toMatch(/url\(/);
  });

  it('cannot inject markup through a picture URL, however hostile', async () => {
    const hostile = [
      'https://cdn.example.com/</script><script>alert(1)</script>',
      'https://cdn.example.com/a.png"onerror="alert(1)',
      "https://cdn.example.com/a.png');}body{display:none}/*",
      // eslint-disable-next-line no-script-url
      'javascript:alert(1)',
      'data:image/svg+xml,<svg onload=alert(1)>',
    ];

    await Promise.all(
      hostile.map(async (source) => {
        const { body, data } = await load('app_a', {
          app_a: { page: { size: 50, image: { src: source } } },
        });
        expect(body).not.toContain('</script><script>');
        expect(body).not.toContain('onerror');
        expect(body).not.toContain('display:none');
        expect(body).not.toContain('alert(1)');
        expect((data.loaders as Record<string, Record<string, unknown>>).page).not.toHaveProperty(
          'image'
        );
      })
    );
  });

  it('falls back, with ONE warning however many pages load, when the setting is bad', async () => {
    const stored = { app_a: { brand: 'nope', page: { size: 5000 }, button: { size: 30 } } };
    const read = jest.fn(async (id: string) => stored[id as keyof typeof stored]);
    const source = createLoadingScreenSource(read, { warn }, Date.now, { maxInFlight: 100 });

    const pages = await Promise.all(
      Array.from({ length: 10 }, async () => {
        const ctx = ctxFor(JSON.stringify({ appId: 'app_a' }));
        await koaExperienceSsr(
          tenant.libraries,
          tenant.queries,
          readExperienceSettings({}, { warn }),
          source
        )(ctx, next);
        return readSsrData(ctx.body);
      })
    );

    // The good piece applies; the bad ones come from the layer below (upstream's own look)
    expect(
      pages.every(
        (data) =>
          (data as { loaders: { button: { size: number }; page: { size: number } } }).loaders.button
            .size === 30
      )
    ).toBe(true);
    expect(pages[0]).not.toHaveProperty('brand');
    expect((pages[0] as { loaders: { page: { size: number } } }).loaders.page.size).toBe(32);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('never breaks the page when the lookup itself fails', async () => {
    const ctx = ctxFor(JSON.stringify({ appId: 'app_a' }));
    const source = createLoadingScreenSource(
      async () => {
        throw new Error('connection reset');
      },
      { warn }
    );

    await koaExperienceSsr(
      tenant.libraries,
      tenant.queries,
      readExperienceSettings({ ATOMI_EXPERIENCE_BRAND: 'lazytax' }, { warn }),
      source
    )(ctx, next);

    expect(readSsrData(ctx.body)).toMatchObject({ brand: 'lazytax' });
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('serves the page with the default look when the lookup is slower than its deadline', async () => {
    const ctx = ctxFor(JSON.stringify({ appId: 'app_a' }));
    const source = createLoadingScreenSource(
      async () =>
        new Promise((resolve) => {
          setTimeout(() => {
            resolve({ brand: 'snatcherseal', page: { size: 99 } });
          }, 600);
        }),
      { warn },
      Date.now,
      { timeoutMs: 40 }
    );
    const started = Date.now();

    await koaExperienceSsr(
      tenant.libraries,
      tenant.queries,
      readExperienceSettings({ ATOMI_EXPERIENCE_BRAND: 'lazytax' }, { warn }),
      source
    )(ctx, next);

    // The page did not wait for the slow answer, and carries the deployment default
    expect(Date.now() - started).toBeLessThan(400);
    expect(readSsrData(ctx.body)).toMatchObject({ brand: 'lazytax' });
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('keeps the theme, app id and sign-in data the page already carried', async () => {
    const ctx = ctxFor(JSON.stringify({ appId: 'app_a', theme: Theme.Dark }));
    await koaExperienceSsr(
      tenant.libraries,
      tenant.queries,
      readExperienceSettings({}, { warn }),
      createLoadingScreenSource(async () => ({ brand: 'lazytax' }), { warn })
    )(ctx, next);

    expect(readSsrData(ctx.body)).toMatchObject({
      brand: 'lazytax',
      signInExperience: { appId: 'app_a', theme: Theme.Dark },
    });
  });

  describe('against the page’s real security headers', () => {
    // eslint-disable-next-line unicorn/consistent-function-scoping
    const pageThrough = async (policy?: string) => {
      const ctx = {
        ...createContextWithRouteParameters({ method: 'GET', url: '/sign-in' }),
        query: {},
        set: jest.fn(),
      };
      await koaExperienceSecurityHeaders('default', headerQueries())(ctx, koaNoop);

      if (policy !== undefined) {
        ctx.res.setHeader('Content-Security-Policy', policy);
      }

      const page = {
        ...ctx,
        path: '/',
        body: `<script>const logtoSsr=${ssrPlaceholder};</script>`,
      };
      jest.spyOn(ctx.cookies, 'get').mockReturnValue(JSON.stringify({ appId: 'app_a' }));

      await koaExperienceSsr(
        tenant.libraries,
        tenant.queries,
        readExperienceSettings({}, { warn }),
        createLoadingScreenSource(async () => ({ page: { size: 80, image: picture } }), { warn })
      )(page, next);

      return {
        csp: String(ctx.res.getHeader('Content-Security-Policy')),
        data: readSsrData(page.body),
      };
    };

    it('lets the sign-in page draw a validated https picture: its img-src allows https', async () => {
      const { csp, data } = await pageThrough();

      expect(csp).toMatch(/img-src [^;]*https:/);
      expect(data.loaders).toMatchObject({ page: { size: 80, image: picture } });
    });

    it('drops the picture, keeping the animation, when the page would block it', async () => {
      const { data } = await pageThrough("default-src 'self'; img-src 'self' data:");

      expect(data.loaders).toMatchObject({ page: { animation: 'upstream', size: 80 } });
      expect((data.loaders as { page: Record<string, unknown> }).page).not.toHaveProperty('image');
    });
  });
});

describe('the lookup of an app’s loading screen', () => {
  it('reads one key of custom_data for one application, and nothing else', async () => {
    const queries: Array<{ sql: string; values: readonly unknown[] }> = [];
    const pool = createMockPool({
      query: async (statement, values) => {
        // eslint-disable-next-line @silverhand/fp/no-mutating-methods
        queries.push({ sql: statement, values });
        return createMockQueryResult([{ loadingScreen: { page: { size: 50 } } }] as never);
      },
    });

    expect(
      await createLoadingScreenQueries(pool).findLoadingScreenByApplicationId('app_a')
    ).toEqual({
      page: { size: 50 },
    });
    expect(queries).toHaveLength(1);
    expect(queries[0]?.sql).toMatch(
      /select custom_data -> \$1 as loading_screen\s+from applications\s+where id = \$2/
    );
    expect(queries[0]?.values).toEqual(['loadingScreen', 'app_a']);
  });

  it('gives undefined for an unknown application, and for one without the key', async () => {
    const none = createMockPool({ query: async () => createMockQueryResult([]) });
    const empty = createMockPool({
      query: async () => createMockQueryResult([{ loadingScreen: null }] as never),
    });

    expect(
      await createLoadingScreenQueries(none).findLoadingScreenByApplicationId('nope')
    ).toBeUndefined();
    expect(
      await createLoadingScreenQueries(empty).findLoadingScreenByApplicationId('app')
    ).toBeUndefined();
  });
});

describe('the account page', () => {
  it('has no trusted app id: it keeps the deployment default and never reads an app’s setting', async () => {
    const tenant = new MockTenant(undefined, undefined, undefined, {
      signInExperiences: {
        getAccountCenterSsrSignInExperience: jest
          .fn()
          .mockResolvedValue({ color: { primaryColor: '#000' } }),
      },
    });
    const body = '<script>const s="__LOGTO_ACCOUNT_CENTER_SSR__";</script>';
    const ctx = { ...createContextWithRouteParameters({ method: 'GET', url: '/account' }), body };
    const getCookie = jest
      .spyOn(ctx.cookies, 'get')
      .mockReturnValue(JSON.stringify({ appId: 'app_a' }));

    await koaAccountCenterSsr(tenant.libraries, 'snatcherseal')(ctx, koaNoop);

    expect(String(ctx.body)).toContain('"brand":"snatcherseal"');
    expect(String(ctx.body)).not.toContain('app_a');
    expect(getCookie).not.toHaveBeenCalled();
  });
});
/* eslint-enable max-lines */
