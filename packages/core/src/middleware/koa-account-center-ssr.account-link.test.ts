import { pickDefault } from '@logto/shared/esm';

import { MockTenant } from '#src/test-utils/tenant.js';
import { createContextWithRouteParameters } from '#src/utils/test-utils.js';

const { jest } = import.meta;
const koaAccountCenterSsr = await pickDefault(import('./koa-account-center-ssr.js'));

const accountLink = {
  target: 'google',
  applicationId: 'website-app',
  receiverId: 'receiver-app',
  returnUrl: 'https://app.example.test/profile',
};

describe('the account page with ACCOUNT_LINK_ONLY', () => {
  it.each([undefined, { color: {} }])(
    'always knows the switch, and never tells its address (sign-in experience: %o)',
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

      // Deployment checks read exactly these two names before they open the account center
      expect(ctx.body).toContain(
        '"accountLink":{"target":"google","returnUrl":"https://app.example.test/profile"}'
      );
      expect(ctx.body).not.toContain('website-app');
      expect(ctx.response.headers).toMatchObject({
        'referrer-policy': 'no-referrer',
        'cache-control': 'no-store',
      });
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
    expect(ctx.response.headers).not.toHaveProperty('referrer-policy');
  });
});
