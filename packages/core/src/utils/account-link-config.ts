/**
 * AtomiCloud fork patch: the account center for one act only, connecting one social provider.
 *
 * `ACCOUNT_LINK_ONLY` is the target of that provider. Unset or empty means plain upstream Logto. The
 * other values are required with it. A wrong value stops the service at start.
 */
import { defaultTenantId } from '@logto/schemas';
import { trySafe } from '@silverhand/essentials';

/**
 * The one tenant where an account can be linked, and whose events the receiver of the notice can ask
 * for. Every other tenant of the instance refuses, whatever is there.
 */
export const isAccountLinkTenant = (tenantId: string) => tenantId === defaultTenantId;

/** Only `google`: the unique index `users__identities_google_user_id` stands for no other target. */
const supportedTarget = 'google';
const minimumKeyLength = 32;

export type AccountLinkConfig = {
  /** The connector target that can be connected. */
  target: string;
  /** Who has to accept the notice before a link is written. */
  notice: { url: string; key: string };
  /** The one address the account page goes to at the end. */
  returnUrl: string;
};

type Env = Record<string, string | undefined>;

const readUrl = (env: Env, name: string, protocols: readonly string[]) => {
  const url = trySafe(() => new URL(env[name] ?? ''));

  // The value itself is never in the message
  if (!url || !protocols.includes(url.protocol) || url.username || url.password || url.hash) {
    throw new Error(
      `${name} must be an absolute ${protocols.join(' or ')} address without a user, a password or a fragment when ACCOUNT_LINK_ONLY is set.`
    );
  }

  return url.href;
};

export const readAccountLinkConfig = (env: Env): AccountLinkConfig | undefined => {
  const target = env.ACCOUNT_LINK_ONLY;

  if (!target) {
    return;
  }

  if (target !== supportedTarget) {
    throw new Error(`ACCOUNT_LINK_ONLY must be empty or "${supportedTarget}".`);
  }

  const key = env.ACCOUNT_LINK_NOTICE_KEY ?? '';

  if (key.length < minimumKeyLength) {
    throw new Error(
      `ACCOUNT_LINK_NOTICE_KEY must have at least ${minimumKeyLength} characters when ACCOUNT_LINK_ONLY is set.`
    );
  }

  return {
    target,
    notice: { url: readUrl(env, 'ACCOUNT_LINK_NOTICE_URL', ['http:', 'https:']), key },
    returnUrl: readUrl(env, 'ACCOUNT_LINK_RETURN_URL', ['https:']),
  };
};
