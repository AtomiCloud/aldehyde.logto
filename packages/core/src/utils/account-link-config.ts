/**
 * AtomiCloud fork patch: the account center for one act only, connecting one social provider.
 *
 * `ACCOUNT_LINK_ONLY` is the target of that provider. Unset or empty means plain upstream Logto. The
 * other values are required with it. A wrong value stops the service at start.
 */
import { accountCenterApplicationId, defaultTenantId } from '@logto/schemas';
import { trySafe } from '@silverhand/essentials';

/**
 * The one tenant where an account can be linked, and whose events and gate the receiver of the events
 * can reach. Every other tenant of the instance refuses, whatever is there.
 */
export const isAccountLinkTenant = (tenantId: string) => tenantId === defaultTenantId;

/** Only `google`: the unique index `users__identities_google_user_id` stands for no other target. */
const supportedTarget = 'google';

export type AccountLinkConfig = {
  /** The connector target that can be connected. */
  target: string;
  /** The one application that can hand a user over. */
  applicationId: string;
  /** The one machine application that stores the links. Only it can open and close the gate. */
  receiverId: string;
  /** The one address the account page goes to at the end. */
  returnUrl: string;
};

type Env = Record<string, string | undefined>;

const readUrl = (env: Env, name: string) => {
  const url = trySafe(() => new URL(env[name] ?? ''));

  // The value itself is never in the message
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.hash) {
    throw new Error(
      `${name} must be an absolute https: address without a user, a password or a fragment when ACCOUNT_LINK_ONLY is set.`
    );
  }

  return url.href;
};

const readApplicationId = (env: Env, name: string, what: string) => {
  const id = env[name] ?? '';

  // The account center can not hand a user over to itself, and it stores nothing
  if (!/^[\w-]{1,21}$/.test(id) || id === accountCenterApplicationId) {
    throw new Error(
      `${name} must be the ID of the application that ${what} when ACCOUNT_LINK_ONLY is set.`
    );
  }

  return id;
};

export const readAccountLinkConfig = (env: Env): AccountLinkConfig | undefined => {
  const target = env.ACCOUNT_LINK_ONLY;

  if (!target) {
    return;
  }

  if (target !== supportedTarget) {
    throw new Error(`ACCOUNT_LINK_ONLY must be empty or "${supportedTarget}".`);
  }

  return {
    target,
    applicationId: readApplicationId(env, 'ACCOUNT_LINK_APPLICATION_ID', 'starts the link'),
    receiverId: readApplicationId(env, 'ACCOUNT_LINK_RECEIVER_ID', 'stores the links'),
    returnUrl: readUrl(env, 'ACCOUNT_LINK_RETURN_URL'),
  };
};
