import { accountLinkGrant } from '@ac/utils/account-link-launch';

import { createAuthenticatedKy } from './base-ky';

const send = async () => {
  const fetch = jest.fn(async (request: Request) => {
    expect(request.headers.get('authorization')).toBe('Bearer token');
    return { ok: true, status: 200, clone: () => ({}) } as unknown as Response;
  });
  await createAuthenticatedKy('token').get('https://auth.example.test/api/x', {
    fetch: fetch as unknown as typeof globalThis.fetch,
  });
  return fetch.mock.calls[0]?.[0].headers.get('account-link-grant');
};

describe('the grant of ACCOUNT_LINK_ONLY', () => {
  const placeholder: unknown = Reflect.get(window, 'logtoSsr');

  afterEach(() => {
    window.sessionStorage.clear();
    Reflect.set(window, 'logtoSsr', placeholder);
  });

  it('goes with every request of the page, and with none without the switch', async () => {
    accountLinkGrant.set('grant-1');
    await expect(send()).resolves.toBeNull();

    Reflect.set(window, 'logtoSsr', {
      accountLink: { target: 'google', returnUrl: 'https://app.example.test/profile' },
    });
    await expect(send()).resolves.toBe('grant-1');

    window.sessionStorage.clear();
    await expect(send()).resolves.toBeNull();
  });
});
