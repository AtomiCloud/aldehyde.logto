import { pickDefault } from '@logto/shared/esm';

import { MockTenant } from '#src/test-utils/tenant.js';
import { createContextWithRouteParameters } from '#src/utils/test-utils.js';

const { jest } = import.meta;
const koaAccountCenterSsr = await pickDefault(import('./koa-account-center-ssr.js'));

const accountLink = {
  target: 'google',
  notice: { url: 'http://notice.example.test', key: 'k'.repeat(32) },
  returnUrl: 'https://app.example.test/profile',
};

describe('the account page with ACCOUNT_LINK_ONLY', () => {
  it.each([undefined, { color: {} }])(
    'always knows the switch, and nothing of the notice (sign-in experience: %o)',
    async (signInExperience) => {
      const tenant = new MockTenant(undefined, undefined, undefined, {
        signInExperiences: {
          // @ts-expect-error -- a part of the settings, or none
          getAccountCenterSsrSignInExperience: jest.fn(async () => {
            if (!signInExperience) {
              throw new Error('no settings');
            }
            return signInExperience;
          }),
        },
      });
      const ctx = {
        ...createContextWithRouteParameters(),
        locale: 'en',
        body: '<script>window.logtoSsr="__LOGTO_ACCOUNT_CENTER_SSR__";</script>',
      };

      await koaAccountCenterSsr(
        tenant.libraries,
        undefined,
        undefined,
        accountLink
      )(ctx, jest.fn());

      expect(ctx.body).toContain(
        '"accountLink":{"target":"google","returnUrl":"https://app.example.test/profile"}'
      );
      expect(ctx.body).not.toMatch(/notice|kkk/);
    }
  );

  it('leaves the page as it is without the switch and without settings', async () => {
    const tenant = new MockTenant(undefined, undefined, undefined, {
      signInExperiences: {
        getAccountCenterSsrSignInExperience: jest.fn(async () => {
          throw new Error('no settings');
        }),
      },
    });
    const body = '<script>window.logtoSsr="__LOGTO_ACCOUNT_CENTER_SSR__";</script>';
    const ctx = { ...createContextWithRouteParameters(), locale: 'en', body };

    await koaAccountCenterSsr(tenant.libraries)(ctx, jest.fn());

    expect(ctx.body).toBe(body);
  });
});
