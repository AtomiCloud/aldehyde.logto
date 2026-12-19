/**
 * AtomiCloud fork patch: a fixed-code test account (for audits and app-store review).
 *
 * When `TEST_ACCOUNT_EMAIL` is set, sign-in codes for exactly that address are always
 * `123456` and are not emailed. Fences (all must hold, else Logto behaves exactly like upstream):
 *
 * - `TEST_ACCOUNT_DOMAIN` is set (a domain we control) and the address is on it;
 * - the code type is `SignIn` only (never MfaVerification, Register, ForgotPassword,
 *   BindNewIdentifier, UserPermissionValidation, Generic or OrganizationInvitation);
 * - a user with that primary email exists and has `customData.testAccount === true`;
 * - at most `maxPerHour` fixed codes per hour per process (past that: a normal random code).
 *
 * Every fixed code issued and every fixed code verified writes one `[test-account]` log line.
 *
 * The flagged user is also read-only from sign-in ({@link assertTestAccountReadOnly}): a sign-in that
 * would change its profile (a password, a username, a linked social identity, an MFA factor) is refused,
 * so whoever holds the public code cannot attach anything to the account.
 */
import { consoleLog } from '@logto/cli/lib/utils.js';
import { TemplateType } from '@logto/connector-kit';
import { type User } from '@logto/schemas';
import { type Nullable } from '@silverhand/essentials';

import RequestError from '#src/errors/RequestError/index.js';

export const fixedTestAccountCode = '123456';
export const defaultTestAccountMaxPerHour = 30;

const allowedTemplateTypes: ReadonlySet<string> = new Set([TemplateType.SignIn]);

/**
 * Refuse a sign-in that would write to the flagged test account (profile fields, password, social or
 * SSO identity, MFA factor). Called at the commit point of both sign-in APIs.
 */
export const assertTestAccountReadOnly = (
  user: Partial<Pick<User, 'customData'>>,
  hasProfileOrMfaWrites: boolean
) => {
  if (hasProfileOrMfaWrites && user.customData?.testAccount === true) {
    consoleLog.warn('[test-account] refused a sign-in that would change the test account');
    throw new RequestError({ code: 'auth.forbidden', status: 403 });
  }
};

type TestAccountConfig = {
  email: string;
  maxPerHour: number;
};

type Logger = { info: (message: string) => void; warn: (message: string) => void };

/** Reads the env. Returns undefined (feature off) when unset, empty, or not on the allowed domain. */
export const readTestAccountConfig = (
  env: Record<string, string | undefined>,
  logger: Logger = consoleLog
): TestAccountConfig | undefined => {
  const email = env.TEST_ACCOUNT_EMAIL?.trim().toLowerCase();

  if (!email) {
    return;
  }

  const domain = env.TEST_ACCOUNT_DOMAIN?.trim().toLowerCase();
  const at = email.lastIndexOf('@');

  if (!domain || at <= 0 || email.slice(at + 1) !== domain) {
    logger.warn(
      '[test-account] TEST_ACCOUNT_EMAIL is not on TEST_ACCOUNT_DOMAIN (or that is unset): the fixed-code test account is OFF'
    );
    return;
  }

  const max = Number(env.TEST_ACCOUNT_MAX_PER_HOUR);

  return {
    email,
    maxPerHour: Number.isInteger(max) && max > 0 ? max : defaultTestAccountMaxPerHour,
  };
};

export type TestAccountGate = {
  /** Whether a new code of `type` for `payload` should be the fixed code (counts against the limit). */
  shouldUseFixedCode: (
    type: string,
    payload: { phone: string } | { email: string }
  ) => Promise<boolean>;
  /** Whether `email` is the configured test address (for log lines only). */
  isTestEmail: (email: Nullable<string> | undefined) => boolean;
};

export const createTestAccountGate = (
  config: TestAccountConfig | undefined,
  findUserByEmail: (email: string) => Promise<Nullable<User>>,
  { now = Date.now, logger = consoleLog }: { now?: () => number; logger?: Logger } = {}
): TestAccountGate => {
  /** When each fixed code of the last hour was issued (for the per-process limit). */
  // eslint-disable-next-line @silverhand/fp/no-let -- the limiter's own state, replaced (never mutated) on each issue
  let issued: readonly number[] = [];

  const isTestEmail = (email: Nullable<string> | undefined) =>
    Boolean(config && email && email.trim().toLowerCase() === config.email);

  const shouldUseFixedCode: TestAccountGate['shouldUseFixedCode'] = async (type, payload) => {
    if (!config || !('email' in payload) || !isTestEmail(payload.email)) {
      return false;
    }

    if (!allowedTemplateTypes.has(type)) {
      return false;
    }

    const user = await findUserByEmail(payload.email);

    if (user?.customData.testAccount !== true) {
      logger.warn(
        `[test-account] no user flagged customData.testAccount=true for the test address: normal code (type=${type})`
      );
      return false;
    }

    const hourAgo = now() - 60 * 60 * 1000;

    const recent = issued.filter((time) => time > hourAgo);

    if (recent.length >= config.maxPerHour) {
      logger.warn(
        `[test-account] limit of ${config.maxPerHour} fixed codes per hour reached: normal code (type=${type})`
      );
      return false;
    }

    // eslint-disable-next-line @silverhand/fp/no-mutation -- see `issued`
    issued = [...recent, now()];
    logger.info(`[test-account] fixed code issued type=${type} user=${user.id}`);

    return true;
  };

  return { shouldUseFixedCode, isTestEmail };
};
