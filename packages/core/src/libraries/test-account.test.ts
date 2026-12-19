import { TemplateType } from '@logto/connector-kit';
import { type Passcode, type User } from '@logto/schemas';

import { mockSignInExperience, mockUser } from '#src/__mocks__/index.js';
import RequestError from '#src/errors/RequestError/index.js';
import { MockQueries } from '#src/test-utils/tenant.js';

import { createPasscodeLibrary } from './passcode.js';
import {
  assertTestAccountReadOnly,
  createTestAccountGate,
  defaultTestAccountMaxPerHour,
  fixedTestAccountCode,
  readTestAccountConfig,
} from './test-account.js';

const { jest } = import.meta;

const testEmail = 'audit@snatcherseal.com';
const flaggedUser: User = {
  ...mockUser,
  primaryEmail: testEmail,
  customData: { testAccount: true },
};
const unflaggedUser: User = { ...mockUser, primaryEmail: testEmail, customData: {} };
const quiet = { info: jest.fn(), warn: jest.fn() };

afterEach(() => {
  jest.clearAllMocks();
});

describe('readTestAccountConfig', () => {
  it('is off when TEST_ACCOUNT_EMAIL is unset or empty', () => {
    expect(readTestAccountConfig({}, quiet)).toBeUndefined();
    expect(readTestAccountConfig({ TEST_ACCOUNT_EMAIL: '  ' }, quiet)).toBeUndefined();
  });

  const domain = 'SnatcherSeal.com';

  it('is on for an address on the domain, normalised', () => {
    expect(
      readTestAccountConfig(
        { TEST_ACCOUNT_EMAIL: ' Audit@SnatcherSeal.com ', TEST_ACCOUNT_DOMAIN: domain },
        quiet
      )
    ).toEqual({ email: testEmail, maxPerHour: defaultTestAccountMaxPerHour });
  });

  it('is off (with a warning) when TEST_ACCOUNT_DOMAIN is unset', () => {
    expect(readTestAccountConfig({ TEST_ACCOUNT_EMAIL: testEmail }, quiet)).toBeUndefined();
    expect(quiet.warn).toHaveBeenCalledTimes(1);
  });

  it('is off (with a warning) for an address on another domain', () => {
    expect(
      readTestAccountConfig(
        { TEST_ACCOUNT_EMAIL: 'audit@gmail.com', TEST_ACCOUNT_DOMAIN: domain },
        quiet
      )
    ).toBeUndefined();
    expect(
      readTestAccountConfig(
        { TEST_ACCOUNT_EMAIL: 'audit@evil-snatcherseal.com', TEST_ACCOUNT_DOMAIN: domain },
        quiet
      )
    ).toBeUndefined();
    expect(
      readTestAccountConfig(
        { TEST_ACCOUNT_EMAIL: 'audit@snatcherseal.com.evil.io', TEST_ACCOUNT_DOMAIN: domain },
        quiet
      )
    ).toBeUndefined();
    expect(quiet.warn).toHaveBeenCalledTimes(3);
  });

  it('honours TEST_ACCOUNT_DOMAIN and TEST_ACCOUNT_MAX_PER_HOUR', () => {
    expect(
      readTestAccountConfig(
        {
          TEST_ACCOUNT_EMAIL: 'qa@example.org',
          TEST_ACCOUNT_DOMAIN: 'example.org',
          TEST_ACCOUNT_MAX_PER_HOUR: '5',
        },
        quiet
      )
    ).toEqual({ email: 'qa@example.org', maxPerHour: 5 });
  });
});

describe('createTestAccountGate', () => {
  const config = { email: testEmail, maxPerHour: 3 };

  it('never matches when the feature is off', async () => {
    const find = jest.fn(async () => flaggedUser);
    const gate = createTestAccountGate(undefined, find, { logger: quiet });
    await expect(gate.shouldUseFixedCode(TemplateType.SignIn, { email: testEmail })).resolves.toBe(
      false
    );
    expect(find).not.toHaveBeenCalled();
  });

  it('matches SignIn for the flagged user, any case', async () => {
    const gate = createTestAccountGate(config, async () => flaggedUser, { logger: quiet });
    await expect(
      gate.shouldUseFixedCode(TemplateType.SignIn, { email: 'AUDIT@snatcherseal.com' })
    ).resolves.toBe(true);
  });

  it.each([
    TemplateType.MfaVerification,
    TemplateType.Register,
    TemplateType.ForgotPassword,
    TemplateType.BindNewIdentifier,
    TemplateType.UserPermissionValidation,
    TemplateType.Generic,
    TemplateType.OrganizationInvitation,
    TemplateType.BindMfa,
  ])('never matches %s, even for the flagged user', async (type) => {
    const find = jest.fn(async () => flaggedUser);
    const gate = createTestAccountGate(config, find, { logger: quiet });
    await expect(gate.shouldUseFixedCode(type, { email: testEmail })).resolves.toBe(false);
  });

  it('never matches other emails or phones', async () => {
    const find = jest.fn(async () => flaggedUser);
    const gate = createTestAccountGate(config, find, { logger: quiet });
    await expect(
      gate.shouldUseFixedCode(TemplateType.SignIn, { email: 'someone@snatcherseal.com' })
    ).resolves.toBe(false);
    await expect(
      gate.shouldUseFixedCode(TemplateType.SignIn, { phone: '6512345678' })
    ).resolves.toBe(false);
    expect(find).not.toHaveBeenCalled();
  });

  it('never matches when the user is missing or not flagged', async () => {
    const missing = createTestAccountGate(config, async () => null, { logger: quiet });
    await expect(
      missing.shouldUseFixedCode(TemplateType.SignIn, { email: testEmail })
    ).resolves.toBe(false);
    const unflagged = createTestAccountGate(config, async () => unflaggedUser, { logger: quiet });
    await expect(
      unflagged.shouldUseFixedCode(TemplateType.SignIn, { email: testEmail })
    ).resolves.toBe(false);
    const truthyString = createTestAccountGate(
      config,
      async () => ({ ...flaggedUser, customData: { testAccount: 'true' } }),
      { logger: quiet }
    );
    await expect(
      truthyString.shouldUseFixedCode(TemplateType.SignIn, { email: testEmail })
    ).resolves.toBe(false);
  });

  it('falls back to normal codes past the hourly limit, and recovers after an hour', async () => {
    const clock = { now: 1_000_000 };
    const gate = createTestAccountGate(config, async () => flaggedUser, {
      logger: quiet,
      now: () => clock.now,
    });
    const ask = async () => gate.shouldUseFixedCode(TemplateType.SignIn, { email: testEmail });
    await expect(ask()).resolves.toBe(true);
    await expect(ask()).resolves.toBe(true);
    await expect(ask()).resolves.toBe(true);
    await expect(ask()).resolves.toBe(false);
    // eslint-disable-next-line @silverhand/fp/no-mutation -- advance the fake clock
    clock.now += 60 * 60 * 1000 + 1;
    await expect(ask()).resolves.toBe(true);
  });
});

describe('passcode library with the test account', () => {
  const insertPasscode = jest.fn(
    async (
      data: Pick<Passcode, 'id' | 'type' | 'code'> & Partial<Passcode>
    ): Promise<Passcode> => ({
      tenantId: 'default',
      interactionJti: null,
      phone: null,
      email: null,
      consumed: false,
      tryCount: 0,
      createdAt: Date.now(),
      ...data,
    })
  );
  const sendMessage = jest.fn();
  const getMessageConnector = jest.fn(async () => ({
    dbEntry: { id: 'connector' },
    metadata: {},
    sendMessage,
  }));
  const findUserByEmail = jest.fn(async (email: string) =>
    email.toLowerCase() === testEmail ? flaggedUser : null
  );

  const queries = new MockQueries({
    passcodes: {
      findUnconsumedPasscodesByJtiAndType: jest.fn(async () => []),
      findUnconsumedPasscodesByIdentifierAndType: jest.fn(async () => []),
      deletePasscodesByIds: jest.fn(),
      insertPasscode,
    },
    signInExperiences: {
      findDefaultSignInExperience: jest.fn().mockResolvedValue(mockSignInExperience),
    },
    users: { findUserByEmail },
  });

  const { createPasscode, sendPasscode } = createPasscodeLibrary(
    queries,
    // @ts-expect-error -- only the method this test needs
    { getMessageConnector },
    createTestAccountGate({ email: testEmail, maxPerHour: 30 }, findUserByEmail, { logger: quiet })
  );

  it('issues 123456 for a test-account sign-in and does not email it', async () => {
    const passcode = await createPasscode('jti', TemplateType.SignIn, { email: testEmail });
    expect(passcode.code).toBe(fixedTestAccountCode);
    const result = await sendPasscode(passcode);
    expect(result.response).toBeUndefined();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('issues and emails a random code for a password reset of the test account', async () => {
    const passcode = await createPasscode('jti', TemplateType.ForgotPassword, { email: testEmail });
    expect(passcode.code).toMatch(/^\d{6}$/);
    expect(passcode.code === fixedTestAccountCode).toBe(false);
    await sendPasscode(passcode);
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it('issues and emails a random code for an email change to the test address', async () => {
    const passcode = await createPasscode('jti', TemplateType.BindNewIdentifier, {
      email: testEmail,
    });
    expect(passcode.code === fixedTestAccountCode).toBe(false);
    await sendPasscode(passcode);
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it('issues and emails a random code for any other user', async () => {
    const passcode = await createPasscode('jti', TemplateType.SignIn, {
      email: 'someone@snatcherseal.com',
    });
    expect(passcode.code === fixedTestAccountCode).toBe(false);
    await sendPasscode(passcode);
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });
});

describe('assertTestAccountReadOnly', () => {
  it('refuses any profile or MFA write to the flagged test account', () => {
    expect(() => {
      assertTestAccountReadOnly(flaggedUser, true);
    }).toMatchError(new RequestError({ code: 'auth.forbidden', status: 403 }));
  });

  it('lets the flagged test account sign in when nothing is written', () => {
    expect(() => {
      assertTestAccountReadOnly(flaggedUser, false);
    }).not.toThrow();
  });

  it('never affects other users', () => {
    expect(() => {
      assertTestAccountReadOnly(unflaggedUser, true);
    }).not.toThrow();
    expect(() => {
      assertTestAccountReadOnly({ customData: { testAccount: 'true' } }, true);
    }).not.toThrow();
  });
});
