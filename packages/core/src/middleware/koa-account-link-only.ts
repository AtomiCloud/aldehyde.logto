import type { MiddlewareType } from 'koa';
import { type IRouterParamContext } from 'koa-router';

import RequestError from '#src/errors/RequestError/index.js';
import type TenantContext from '#src/tenants/TenantContext.js';
import { isAccountLinkTenant } from '#src/utils/account-link-config.js';
import assertThat from '#src/utils/assert-that.js';

import { type WithAuthContext } from './koa-auth/types.js';

/**
 * Every user API that is there with `ACCOUNT_LINK_ONLY`, by method and exact path. The account page
 * needs one read, the profile: it tells whether the user has an email and is connected already. The
 * settings and the phrases it loads are public APIs, not user APIs.
 */
const allowedRequests: ReadonlySet<string> = new Set([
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
 * Another tenant than the one of `isAccountLinkTenant` gets none at all, so there is no attempt, no
 * notice and no link in it.
 *
 * The test account (libraries/test-account.ts) can be opened by anybody, so it gets none of them.
 */
export default function koaAccountLinkOnly<
  StateT,
  ContextT extends IRouterParamContext,
  ResponseT,
>({
  id: tenantId,
  queries: {
    users: { findUserById },
  },
}: Pick<TenantContext, 'id' | 'queries'>): MiddlewareType<
  StateT,
  WithAuthContext<ContextT>,
  ResponseT
> {
  return async (ctx, next) => {
    const forbidden = new RequestError({ code: 'auth.forbidden', status: 403 });

    assertThat(isAccountLinkTenant(tenantId), forbidden);
    assertThat(allowedRequests.has(`${ctx.method} ${ctx.path}`), forbidden);

    const { customData } = await findUserById(ctx.auth.id);
    assertThat(customData.testAccount !== true, forbidden);

    return next();
  };
}
