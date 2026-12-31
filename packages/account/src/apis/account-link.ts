import { createAuthenticatedKy } from './base-ky';

/** What the server tells the page of the user who was handed over, and only that. */
export type HandedOverUser = { id: string; primaryEmail?: string; isLinked: boolean };

export const getHandedOverUser = async (accessToken: string) =>
  createAuthenticatedKy(accessToken).get('/api/my-account').json<HandedOverUser>();

/** AtomiCloud fork: hand in the value that the page was opened with, see `utils/account-link-launch`. */
export const redeemAccountLinkLaunch = async (accessToken: string, launch: string) =>
  createAuthenticatedKy(accessToken)
    .post('/api/my-account/link-launches/redeem', { json: { launch } })
    .json<{ grant: string; expiresAt: string }>();
