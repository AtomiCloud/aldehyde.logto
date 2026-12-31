import { getAccountLink } from './account-link';

/**
 * AtomiCloud fork: with `ACCOUNT_LINK_ONLY` the page is opened with a value in the fragment of its
 * address, which says that the application handed its user over. The page hands it in once and gets a
 * grant, which every request carries. Both stay in this tab.
 */
const storagePrefix = 'logto:account-center:';
const launchKey = `${storagePrefix}link-launch`;
const grantKey = `${storagePrefix}link-grant`;
const launchParameter = 'launch';
/** Where the sign-in of this page keeps its tokens, and who was suggested for it. */
const tokenKeys = ['idToken', 'refreshToken', 'accessToken'].map((key) => `${storagePrefix}${key}`);
const loginHintKey = `${storagePrefix}login-hint`;

/**
 * Take the value out of the address, before anything else runs. Whoever comes with a new value goes
 * on with nothing that was there before: not the grant of this tab, and not the tokens of an earlier
 * visit, which can be of another user and tell the address of that user.
 */
export const takeAccountLinkLaunch = () => {
  const { hash, pathname, search } = window.location;
  const launch = getAccountLink() && new URLSearchParams(hash.slice(1)).get(launchParameter);

  if (typeof launch !== 'string') {
    return;
  }

  window.history.replaceState(window.history.state, '', `${pathname}${search}`);
  window.sessionStorage.removeItem(grantKey);
  window.sessionStorage.removeItem(loginHintKey);

  for (const key of tokenKeys) {
    window.localStorage.removeItem(key);
  }

  window.sessionStorage.setItem(launchKey, launch);
};

export const accountLinkLaunch = {
  has: () => Boolean(window.sessionStorage.getItem(launchKey)),
  /** Gone after this, whatever comes of it: it is good for one try. */
  use: () => {
    const launch = window.sessionStorage.getItem(launchKey);
    window.sessionStorage.removeItem(launchKey);

    return launch ?? undefined;
  },
};

export const accountLinkGrant = {
  get: () => window.sessionStorage.getItem(grantKey) ?? undefined,
  set: (grant: string) => {
    window.sessionStorage.setItem(grantKey, grant);
  },
};
