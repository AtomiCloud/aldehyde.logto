import { createAuthenticatedKy } from './base-ky';

/** AtomiCloud fork: hand in the value that the page was opened with, see `utils/account-link-launch`. */
export const redeemAccountLinkLaunch = async (accessToken: string, launch: string) =>
  createAuthenticatedKy(accessToken)
    .post('/api/my-account/link-launches/redeem', { json: { launch } })
    .json<{ grant: string; expiresAt: string }>();
