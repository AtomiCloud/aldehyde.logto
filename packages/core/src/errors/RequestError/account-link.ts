import RequestError from './index.js';

/** AtomiCloud fork: the refusals of an attempt to connect a social account (libraries/account-link). */

const providerName = (target: string) => target.charAt(0).toUpperCase() + target.slice(1);

/** The social account opens another user. The words say no more than that it did not work. */
export const buildAccountLinkRefusedError = (target: string) =>
  new RequestError({
    code: 'user.account_link_refused',
    status: 422,
    provider: providerName(target),
  });

/** Not one attempt of this user and this session, too old, a proof is missing, or used already. */
export const buildAccountLinkExpiredError = () =>
  new RequestError({ code: 'user.account_link_expired', status: 403 });

/** Nothing was written and nothing is wrong with the attempt: the same request can come again. */
export const buildAccountLinkTryAgainError = () =>
  new RequestError({ code: 'user.account_link_try_again', status: 503 });

/** For the receiver of the notice: there is no such attempt of this user in this tenant. */
export const buildAccountLinkEventUnknownError = () =>
  new RequestError({ code: 'user.account_link_event_unknown', status: 404 });

/** For the receiver of the notice: it acknowledged a state that the attempt does not have. */
export const buildAccountLinkEventStateError = () =>
  new RequestError({ code: 'user.account_link_event_state_mismatch', status: 409 });
