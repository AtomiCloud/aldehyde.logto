import { accountCenterApplicationId } from '@logto/schemas';
import type { MiddlewareType } from 'koa';
import { type IRouterParamContext } from 'koa-router';

import { buildAccountLinkStartAgainError } from '#src/errors/RequestError/account-link.js';
import RequestError from '#src/errors/RequestError/index.js';
import type TenantContext from '#src/tenants/TenantContext.js';
import { type AccountLinkConfig, isAccountLinkTenant } from '#src/utils/account-link-config.js';
import assertThat from '#src/utils/assert-that.js';

import { type WithAuthContext } from './koa-auth/types.js';

/** The one request of the application that hands a user over. */
const accountLinkLaunchRequest = 'POST /my-account/link-launches';
/** The first request of the account page. It gives the grant that the others need. */
const accountLinkRedeemRequest = 'POST /my-account/link-launches/redeem';
const accountLinkGrantHeader = 'account-link-grant';

/**
 * Every other user API that is there with `ACCOUNT_LINK_ONLY`, by method and exact path. The account
 * page needs one read, the profile: it tells whether the user has an email and is connected already.
 * The settings and the phrases it loads are public APIs, not user APIs.
 */
const grantedRequests: ReadonlySet<string> = new Set([
  'GET /my-account',
  'POST /verifications/verification-code',
  'POST /verifications/verification-code/verify',
  'POST /verifications/social',
  'POST /verifications/social/verify',
  'POST /my-account/identities',
]);

/**
 * AtomiCloud fork: answer 403 to every user API that is not in the list, also to one that comes
 * later. Has to be the first middleware of the user router after the authentication.
 *
 * - The hand-over takes only a token of the one application of the configuration, everything else only
 *   a token of the account page itself.
 * - Everything after the hand-over needs the grant that it gave: exactly that one, still alive, of this
 *   user in this session. So no answer holds anything of a user who was not handed over.
 * - Another tenant than the one of `isAccountLinkTenant` gets nothing at all, so there is no attempt
 *   and no link in it.
 * - The test account (libraries/test-account.ts) can be opened by anybody, so it gets nothing.
 */
export default function koaAccountLinkOnly<StateT, ContextT extends IRouterParamContext, ResponseT>(
  {
    id: tenantId,
    queries: {
      accountLinkLaunches,
      users: { findUserById },
    },
  }: Pick<TenantContext, 'id' | 'queries'>,
  { applicationId }: Pick<AccountLinkConfig, 'applicationId'>
): MiddlewareType<StateT, WithAuthContext<ContextT>, ResponseT> {
  return async (ctx, next) => {
    const forbidden = new RequestError({ code: 'auth.forbidden', status: 403 });
    const request = `${ctx.method} ${ctx.path}`;
    const isLaunch = request === accountLinkLaunchRequest;
    const isGranted = grantedRequests.has(request);
    const { id: userId, clientId, sessionUid } = ctx.auth;

    assertThat(isAccountLinkTenant(tenantId), forbidden);
    assertThat(isLaunch || isGranted || request === accountLinkRedeemRequest, forbidden);
    assertThat(clientId === (isLaunch ? applicationId : accountCenterApplicationId), forbidden);

    const { customData } = await findUserById(userId);
    assertThat(customData.testAccount !== true, forbidden);

    if (isGranted) {
      const grant = ctx.get(accountLinkGrantHeader);
      const launchId =
        grant &&
        sessionUid &&
        (await accountLinkLaunches.findIdByGrant(grant, { userId, sessionUid }));

      assertThat(launchId, buildAccountLinkStartAgainError());
      ctx.auth = { ...ctx.auth, accountLinkLaunchId: launchId };
    }

    return next();
  };
}
