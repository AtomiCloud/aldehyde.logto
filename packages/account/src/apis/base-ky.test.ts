import ky from 'ky';

import { accountLinkGrant } from '@ac/utils/account-link-launch';

import { createAuthenticatedKy } from './base-ky';

jest.mock('ky', () => ({ __esModule: true, default: { create: jest.fn() } }));

/** The headers of a request after the hooks. The browser of the tests has no `Request` for ky itself. */
const readHeaders = async () => {
  createAuthenticatedKy('token');
  const headers = new Map<string, string>();
  const request = { headers } as unknown as Request;
  const hooks = jest.mocked(ky.create).mock.lastCall?.[0].hooks?.beforeRequest ?? [];
  await Promise.all(hooks.map(async (hook) => hook(request, {} as Parameters<typeof hook>[1])));
  return Object.fromEntries(headers);
};

describe('the grant of ACCOUNT_LINK_ONLY', () => {
  const placeholder: unknown = Reflect.get(window, 'logtoSsr');

  afterEach(() => {
    window.sessionStorage.clear();
    Reflect.set(window, 'logtoSsr', placeholder);
  });

  it('goes with every request of the page, and with none without the switch', async () => {
    accountLinkGrant.set('grant-1');
    await expect(readHeaders()).resolves.toEqual({ Authorization: 'Bearer token' });

    Reflect.set(window, 'logtoSsr', {
      accountLink: { target: 'google', returnUrl: 'https://app.example.test/profile' },
    });
    await expect(readHeaders()).resolves.toEqual({
      Authorization: 'Bearer token',
      'account-link-grant': 'grant-1',
    });

    window.sessionStorage.clear();
    await expect(readHeaders()).resolves.toEqual({ Authorization: 'Bearer token' });
  });
});
