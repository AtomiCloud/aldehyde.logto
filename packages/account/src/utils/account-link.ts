import { type AccountCenterSsrData } from '@logto/schemas';

type AccountLink = NonNullable<AccountCenterSsrData['accountLink']>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/**
 * AtomiCloud fork: with `ACCOUNT_LINK_ONLY` the server says here which provider can be connected and
 * where to go at the end. Undefined means the whole account center, as upstream.
 */
export const getAccountLink = (): AccountLink | undefined => {
  const data: unknown = 'logtoSsr' in window ? window.logtoSsr : undefined;
  const accountLink = isRecord(data) ? data.accountLink : undefined;

  return isRecord(accountLink) &&
    typeof accountLink.target === 'string' &&
    typeof accountLink.returnUrl === 'string'
    ? { target: accountLink.target, returnUrl: accountLink.returnUrl }
    : undefined;
};
