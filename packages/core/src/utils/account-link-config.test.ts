import { adminTenantId, defaultTenantId } from '@logto/schemas';

import { isAccountLinkTenant, readAccountLinkConfig } from './account-link-config.js';

const env = {
  ACCOUNT_LINK_ONLY: 'google',
  ACCOUNT_LINK_APPLICATION_ID: 'website-app',
  ACCOUNT_LINK_RECEIVER_ID: 'receiver-app',
  ACCOUNT_LINK_RETURN_URL: 'https://app.example.test/profile',
};

describe('isAccountLinkTenant', () => {
  it('is one tenant only', () => {
    expect(isAccountLinkTenant(defaultTenantId)).toBe(true);
    expect([adminTenantId, 'other', 'Default', ''].some((id) => isAccountLinkTenant(id))).toBe(
      false
    );
  });
});

describe('readAccountLinkConfig', () => {
  it('is off when unset or empty, whatever the other values are', () => {
    expect(readAccountLinkConfig({})).toBeUndefined();
    expect(readAccountLinkConfig({ ...env, ACCOUNT_LINK_ONLY: '' })).toBeUndefined();
    expect(readAccountLinkConfig({ ACCOUNT_LINK_RETURN_URL: 'nonsense' })).toBeUndefined();
  });

  it('reads a whole set of values', () => {
    expect(readAccountLinkConfig(env)).toEqual({
      target: 'google',
      applicationId: env.ACCOUNT_LINK_APPLICATION_ID,
      receiverId: env.ACCOUNT_LINK_RECEIVER_ID,
      returnUrl: env.ACCOUNT_LINK_RETURN_URL,
    });
  });

  it.each([
    ['ACCOUNT_LINK_ONLY', 'github'],
    ['ACCOUNT_LINK_ONLY', 'Google'],
    ['ACCOUNT_LINK_ONLY', ' google'],
    ['ACCOUNT_LINK_ONLY', ' '],
    ['ACCOUNT_LINK_APPLICATION_ID', undefined],
    ['ACCOUNT_LINK_APPLICATION_ID', ' website-app'],
    ['ACCOUNT_LINK_APPLICATION_ID', 'w'.repeat(22)],
    ['ACCOUNT_LINK_APPLICATION_ID', 'account-center'],
    ['ACCOUNT_LINK_RECEIVER_ID', undefined],
    ['ACCOUNT_LINK_RECEIVER_ID', ''],
    ['ACCOUNT_LINK_RECEIVER_ID', 'receiver-app '],
    ['ACCOUNT_LINK_RECEIVER_ID', 'r'.repeat(22)],
    ['ACCOUNT_LINK_RECEIVER_ID', 'account-center'],
    ['ACCOUNT_LINK_RETURN_URL', undefined],
    ['ACCOUNT_LINK_RETURN_URL', 'http://app.example.test/profile'],
    ['ACCOUNT_LINK_RETURN_URL', 'https://user:made-up@app.example.test'],
    ['ACCOUNT_LINK_RETURN_URL', 'data:text/html,nothing'],
  ])('refuses %s = %s, and never shows the value', (name, value) => {
    const read = () => readAccountLinkConfig({ ...env, [name]: value });

    expect(read).toThrow(name);

    if (value && value.trim().length > 0 && name !== 'ACCOUNT_LINK_ONLY') {
      expect(read).not.toThrow(value);
    }
  });
});
