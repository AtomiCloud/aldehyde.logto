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

/** No grant, or one that does not count here: the user has to come from the application again. */
export const buildAccountLinkStartAgainError = () =>
  new RequestError({ code: 'user.account_link_start_again', status: 403 });

/** The application handed over another user than the one of this session. */
export const buildAccountLinkOtherUserError = () =>
  new RequestError({ code: 'user.account_link_other_user', status: 403 });

/** For the receiver of the events: there is no such link in this tenant. */
export const buildAccountLinkEventUnknownError = () =>
  new RequestError({ code: 'user.account_link_event_unknown', status: 404 });

/** For the receiver of the events: a later round has begun, the gate was closed, or it took too long. */
export const buildAccountLinkRoundOverError = () =>
  new RequestError({ code: 'user.account_link_round_over', status: 409 });
