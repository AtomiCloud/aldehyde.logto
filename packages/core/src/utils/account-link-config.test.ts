import { adminTenantId, defaultTenantId } from '@logto/schemas';

import { isAccountLinkTenant, readAccountLinkConfig } from './account-link-config.js';

const env = {
  ACCOUNT_LINK_ONLY: 'google',
  ACCOUNT_LINK_NOTICE_URL: 'http://notice.example.test/account-link',
  ACCOUNT_LINK_NOTICE_KEY: 'k'.repeat(32),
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
      notice: { url: env.ACCOUNT_LINK_NOTICE_URL, key: env.ACCOUNT_LINK_NOTICE_KEY },
      returnUrl: env.ACCOUNT_LINK_RETURN_URL,
    });
  });

  it.each([
    ['ACCOUNT_LINK_ONLY', 'github'],
    ['ACCOUNT_LINK_ONLY', 'Google'],
    ['ACCOUNT_LINK_ONLY', ' google'],
    ['ACCOUNT_LINK_ONLY', ' '],
    ['ACCOUNT_LINK_NOTICE_URL', undefined],
    ['ACCOUNT_LINK_NOTICE_URL', '/account-link'],
    ['ACCOUNT_LINK_NOTICE_URL', 'ftp://notice.example.test'],
    ['ACCOUNT_LINK_NOTICE_URL', 'http://user:made-up@notice.example.test'],
    ['ACCOUNT_LINK_NOTICE_KEY', undefined],
    ['ACCOUNT_LINK_NOTICE_KEY', 'k'.repeat(31)],
    ['ACCOUNT_LINK_RETURN_URL', undefined],
    ['ACCOUNT_LINK_RETURN_URL', 'http://app.example.test/profile'],
    ['ACCOUNT_LINK_RETURN_URL', 'data:text/html,nothing'],
  ])('refuses %s = %s, and never shows the value', (name, value) => {
    const read = () => readAccountLinkConfig({ ...env, [name]: value });

    expect(read).toThrow(name);

    if (value && value.trim().length > 0 && name !== 'ACCOUNT_LINK_ONLY') {
      expect(read).not.toThrow(value);
    }
  });
});
