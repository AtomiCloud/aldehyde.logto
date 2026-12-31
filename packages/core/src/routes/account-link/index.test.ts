/* eslint-disable max-lines -- every request of the attempt against the real user router */
/* eslint-disable no-await-in-loop -- one request after the other */
import { TemplateType } from '@logto/connector-kit';
import { UserScope } from '@logto/core-kit';
import {
  AccountCenterControlValue,
  ConnectorType,
  VerificationType,
  adminTenantId,
  defaultTenantId,
  type AccountCenter,
  type AccountLinkAttempt,
  type Identity,
  type JsonObject,
  type User,
} from '@logto/schemas';
import { createMockUtils } from '@logto/shared/esm';
import { type Nullable } from '@silverhand/essentials';
import Koa from 'koa';
import { Provider } from 'oidc-provider';
import Sinon from 'sinon';
import request from 'supertest';

import { mockSignInExperience, mockUser } from '#src/__mocks__/index.js';
import { buildAccountLinkExpiredError } from '#src/errors/RequestError/account-link.js';
import RequestError from '#src/errors/RequestError/index.js';
import koaErrorHandler from '#src/middleware/koa-error-handler.js';
import koaI18next from '#src/middleware/koa-i18next.js';
import type Libraries from '#src/tenants/Libraries.js';
import type Queries from '#src/tenants/Queries.js';
import { mockEnvSet } from '#src/test-utils/env-set.js';
import { MockTenant, type Partial2 } from '#src/test-utils/tenant.js';

import type { UserRouter } from '../types.js';

const { jest } = import.meta;
const { mockEsmWithActual } = createMockUtils(jest);

const { assertFirstPartyClient } = await mockEsmWithActual(
  '#src/utils/assert-first-party-client.js',
  () => ({ assertFirstPartyClient: jest.fn(), isFirstPartyClient: jest.fn(async () => true) })
);

const { createRouters } = await import('../init.js');

const config = {
  target: 'google',
  applicationId: 'website-app',
  receiverId: 'receiver-app',
  returnUrl: 'https://app.example.test/profile',
};
const email = 'somebody@example.test';
const user: User = { ...mockUser, primaryEmail: email, identities: {}, customData: {} };
const owner = {
  userId: user.id,
  sessionUid: 'session-1',
  target: 'google',
  launchId: 'launch-1',
};
const attempt: AccountLinkAttempt = {
  tenantId: 'fake_tenant',
  id: 'event-1',
  ...owner,
  email,
  codeVerificationId: 'code-record',
  codeVerifiedAt: null,
  socialVerificationId: null,
  socialVerifiedAt: null,
  createdAt: Date.now(),
  noticeEmail: null,
  committedAt: null,
  acknowledgedAt: null,
};
const [noAttempt]: AccountLinkAttempt[] = [];
const withCode = { ...attempt, codeVerifiedAt: Date.now() };
const withRedirect = { ...withCode, socialVerificationId: 'social-record' };
const ready = { ...withRedirect, socialVerifiedAt: Date.now() };
const expired = { status: 403, body: { code: 'user.account_link_expired' } };
const forbidden = { status: 403, body: { code: 'auth.forbidden' } };
const startAgain = { status: 403, body: { code: 'user.account_link_start_again' } };
const tryAgain = { status: 503, body: { code: 'user.account_link_try_again' } };

const codeData = {
  type: VerificationType.EmailVerificationCode,
  identifier: { type: 'email', value: email },
  templateType: TemplateType.UserPermissionValidation,
  verified: true,
};
const socialUserInfo = { id: 'sub-1', email: 'other@example.test' };
const { origin } = mockEnvSet.endpoint;
const redirectUri = `${origin}/callback/google`;
const socialData = {
  type: VerificationType.Social,
  connectorId: 'google',
  connectorSession: { state: 'state-1', redirectUri },
};
const encryptedTokenSet = {
  encryptedTokenSetBase64: 'dG9rZW5z',
  metadata: { hasRefreshToken: false },
};
const records: Record<string, JsonObject> = {
  'code-record': codeData,
  'social-record': { ...socialData, socialUserInfo },
  'record-with-tokens': { ...socialData, socialUserInfo, encryptedTokenSet },
};

type Redeemed = Awaited<ReturnType<Queries['accountLinkLaunches']['redeem']>>;

const accessToken = {
  accountId: user.id,
  clientId: 'account-center',
  sessionUid: 'session-1',
  // The page asks for no more, so no token of it tells anything
  scopes: new Set(['openid']),
};
/** The token of the application's own session. */
const websiteToken = {
  ...accessToken,
  clientId: config.applicationId,
  sessionUid: 'website-session',
};
const provider = new Provider('https://logto.test');
const findToken = jest.fn(async (): Promise<Partial<typeof accessToken>> => accessToken);

const findUserById = jest.fn(async () => user);
const updateUserById = jest.fn(async () => user);
const hasUserWithIdentity = jest.fn(async () => false);
const findDefaultAccountCenter = jest.fn(
  async (): Promise<AccountCenter> => ({
    tenantId: 'fake_tenant',
    id: 'default',
    enabled: true,
    fields: { social: AccountCenterControlValue.Edit, email: AccountCenterControlValue.ReadOnly },
    webauthnRelatedOrigins: [],
    deleteAccountUrl: null,
    customCss: null,
    profileFields: [],
    maximumAuthenticationAgeInSeconds: 600,
  })
);
const attempts = {
  start: jest.fn(async () => attempt),
  findOpen: jest.fn(async (): Promise<AccountLinkAttempt | undefined> => attempt),
  setCodeVerified: jest.fn(),
  startSocial: jest.fn(),
  setSocialVerified: jest.fn(),
  commit: jest.fn(
    async (_: {
      readIdentity: (proofs: { code: JsonObject; social: JsonObject; email: string }) => Identity;
    }) => user
  ),
  cleanUp: jest.fn(),
};
const launches = {
  create: jest.fn(async (..._: unknown[]) => 'made-up-launch'),
  redeem: jest.fn(
    async (..._: unknown[]): Promise<Redeemed> => ({
      result: 'granted',
      grant: 'made-up-grant',
      expiresAt: Date.UTC(2020, 1, 2, 3, 4, 5),
    })
  ),
  findIdByGrant: jest.fn(
    async (grant: string): Promise<Nullable<string>> => (grant === 'grant-1' ? 'launch-1' : null)
  ),
};
const isGateOpen = jest.fn(async () => true);
const connector = (target: string, type = ConnectorType.Social, id = 'google') => ({
  type,
  metadata: { id: 'google-universal', target },
  dbEntry: { id },
  getAuthorizationUri: async () => 'https://provider.example.test/authorize',
});
const getConnector = jest.fn(async () => connector('google'));
const getUserInfoWithOptionalTokenResponse = jest.fn(async (..._: unknown[]) => ({
  userInfo: socialUserInfo,
}));
const upsertSocialTokenSetSecret = jest.fn();
const passcodes = {
  createPasscode: jest.fn(async (..._: unknown[]) => ({})),
  sendPasscode: jest.fn(),
  verifyPasscode: jest.fn(),
  buildVerificationCodeContext: jest.fn(async () => ({})),
};

const createUserRouter = (accountLink?: typeof config, tenantId = defaultTenantId) => {
  const tenant = new MockTenant(
    provider,
    {
      users: { findUserById, updateUserById, hasUserWithIdentity },
      accountCenters: {
        findDefaultAccountCenter,
        getMaximumAuthenticationAgeInSeconds: async () => 600,
      },
      accountLinkAttempts: attempts,
      accountLinkLaunches: launches,
      accountLinkGates: { isOpen: isGateOpen },
      signInExperiences: { findDefaultSignInExperience: async () => mockSignInExperience },
      verificationRecords: {
        findActiveVerificationRecordById: async (id: string) =>
          records[id] && { id, data: records[id], userId: user.id },
      },
    } as unknown as Partial2<Queries>,
    undefined,
    {
      socials: { getConnector, getUserInfoWithOptionalTokenResponse, upsertSocialTokenSetSecret },
      passcodes,
    } as unknown as Partial2<Libraries>
  );
  // eslint-disable-next-line @silverhand/fp/no-mutation -- the mock has one fixed ID
  tenant.id = tenantId;
  // The routers are in a fixed order, the one of the users is the last
  const router = createRouters(tenant, accountLink).at(-1) as UserRouter | undefined;

  if (!router) {
    throw new Error('no user router');
  }

  return router;
};

const createRequest = (router: ReturnType<typeof createUserRouter>) => {
  const app = new Koa();
  app.use(koaI18next()).use(koaErrorHandler());
  app.use(router.routes()).use(router.allowedMethods());
  return request(app.callback());
};
const userRequest = createRequest(createUserRouter(config));

type Answer = { status: number; body: Record<string, string> };
const send = async (
  method: 'get' | 'post',
  path: string,
  body?: JsonObject,
  grant = 'grant-1'
): Promise<Answer> => {
  const pending = userRequest[method](path)
    .set('authorization', 'Bearer token')
    .set('account-link-grant', grant);
  return body ? pending.send(body) : pending;
};
const launchPath = '/my-account/link-launches';
const askForLaunch = async (body?: JsonObject) =>
  send('post', launchPath, body ?? { purpose: 'google' }, '');
const redeem = async (body?: JsonObject) =>
  send('post', `${launchPath}/redeem`, body ?? { launch: 'launch-value' }, '');
const steps = {
  sendCode: async (body: JsonObject = {}) =>
    send('post', '/verifications/verification-code', {
      identifier: { type: 'email', value: email },
      ...body,
    }),
  verifyCode: async (body: JsonObject = {}) =>
    send('post', '/verifications/verification-code/verify', {
      identifier: { type: 'email', value: email },
      verificationId: 'code-record',
      code: '000000',
      ...body,
    }),
  startSocial: async (body: JsonObject = {}) =>
    send('post', '/verifications/social', {
      connectorId: 'google',
      state: 'state-1',
      redirectUri,
      ...body,
    }),
  verifySocial: async (connectorData: JsonObject = {}, verificationRecordId = 'social-record') =>
    send('post', '/verifications/social/verify', {
      verificationRecordId,
      connectorData: { code: 'code', state: 'state-1', redirectUri, ...connectorData },
    }),
  link: async (newIdentifierVerificationRecordId = 'social-record') =>
    send('post', '/my-account/identities', { newIdentifierVerificationRecordId }),
};
const listRequests = (router: ReturnType<typeof createUserRouter>) => [
  ...new Set(
    router.stack.flatMap(({ methods, path }) =>
      methods.map((method) => `${method} ${path.replaceAll(/:\w+/g, 'x')}`)
    )
  ),
];
const expectNothingWritten = () => {
  expect(attempts.commit).not.toHaveBeenCalled();
  expect(updateUserById).not.toHaveBeenCalled();
};
/** Only with the grant of a hand-over. */
const granted = [
  'GET /my-account',
  'POST /my-account/identities',
  'POST /verifications/social',
  'POST /verifications/social/verify',
  'POST /verifications/verification-code',
  'POST /verifications/verification-code/verify',
];
const launchRequest = `POST ${launchPath}`;
const pageRequests = [...granted, `${launchRequest}/redeem`];
const allowed = [launchRequest, ...pageRequests];

describe('the user APIs with ACCOUNT_LINK_ONLY', () => {
  beforeAll(() => {
    Sinon.stub(provider, 'AccessToken').value({ find: findToken });
  });

  afterAll(() => {
    Sinon.restore();
  });

  afterEach(() => {
    jest.clearAllMocks();
    // Also drops an answer for one call that the test did not come to
    attempts.findOpen.mockReset().mockResolvedValue(attempt);
    findUserById.mockReset().mockResolvedValue(user);
    findToken.mockReset().mockResolvedValue(accessToken);
    hasUserWithIdentity.mockReset().mockResolvedValue(false);
    isGateOpen.mockReset().mockResolvedValue(true);
  });

  describe('the list', () => {
    it.each([
      { token: accessToken, open: pageRequests },
      { token: websiteToken, open: [launchRequest] },
    ])(
      'answers 403 to every request but these, also to one that comes later: %o',
      async ({ token, open }) => {
        findToken.mockResolvedValue(token);
        const router = createUserRouter(config);
        router.get('/my-account/something-new', (ctx) => {
          ctx.body = 'open';
        });
        const requests = listRequests(router);
        const app = createRequest(router);
        expect(requests).toContain('GET /my-account/something-new');
        expect(requests).toContain('PUT /my-account/identities');
        expect(requests).toContain('DELETE /my-account/identities/x');
        expect(requests).toContain('POST /my-account/primary-email');
        expect(requests).toContain('POST /my-account/password');
        expect(requests).toContain('POST /verifications/password');
        expect(requests.length).toBeGreaterThan(40);

        const answered = await Promise.all(
          requests.map(async (line) => {
            const [method = '', path = ''] = line.split(' ');
            const verb = method.toLowerCase();
            const answer: Answer = await app[verb as 'get'](path).set(
              'authorization',
              'Bearer token'
            );
            const { status, body } = answer;
            // An answer to HEAD has no body
            const refused = status === 403 && (method === 'HEAD' || body.code === 'auth.forbidden');
            return refused ? undefined : line;
          })
        );
        expect(answered.filter(Boolean).slice().sort()).toEqual(open.slice().sort());
      }
    );

    it.each(['/my-account/', '/My-Account', '/my-account/identities/', '/my-account/%69dentities'])(
      'takes no other spelling: %s',
      async (path) => {
        const [read, write] = await Promise.all([send('get', path), send('post', path, {})]);
        expect(read.status).not.toBe(200);
        expect(write.status).not.toBe(204);
        expect(attempts.findOpen).not.toHaveBeenCalled();
      }
    );

    it.each(allowed)('takes only the application that it is for: %s', async (line) => {
      const [method, path = ''] = line.split(' ');
      const isForWebsite = line === launchRequest;

      for (const clientId of ['third', isForWebsite ? 'account-center' : config.applicationId]) {
        findToken.mockResolvedValueOnce({ ...accessToken, clientId });
        await expect(send(method === 'GET' ? 'get' : 'post', path, {})).resolves.toMatchObject(
          forbidden
        );
      }
      expect(launches.create).not.toHaveBeenCalled();
      expect(launches.redeem).not.toHaveBeenCalled();
      expect(launches.findIdByGrant).not.toHaveBeenCalled();
      expect(attempts.findOpen).not.toHaveBeenCalled();
    });

    it.each(granted)(
      'needs the grant of the hand-over, whatever else is there: %s',
      async (line) => {
        const [method, path = ''] = line.split(' ');
        const verb = method === 'GET' ? 'get' : 'post';

        for (const grant of ['', 'grant-of-another-hand-over']) {
          const answer = await send(verb, path, verb === 'post' ? {} : undefined, grant);
          expect({ status: answer.status, body: { code: answer.body.code } }).toEqual(startAgain);
          expect(JSON.stringify(answer.body)).not.toMatch(/example\.test/);
        }
        findToken.mockResolvedValueOnce({ ...accessToken, sessionUid: undefined });
        await expect(send(verb, path)).resolves.toMatchObject(startAgain);

        // This user in this session, nothing the request says
        expect(launches.findIdByGrant.mock.calls).toEqual([
          ['grant-of-another-hand-over', { userId: user.id, sessionUid: 'session-1' }],
        ]);
        expect(attempts.findOpen).not.toHaveBeenCalled();
        expect(passcodes.sendPasscode).not.toHaveBeenCalled();
      }
    );

    it('tells the page who it is, with a token that tells nothing', async () => {
      findUserById.mockResolvedValue({
        ...user,
        identities: {
          google: { userId: 'sub-1', details: { email: 'other@example.test' } },
          github: { userId: 'hub' },
        },
      });
      const answer = await userRequest
        .get('/my-account')
        .set('authorization', 'Bearer token')
        .set('account-link-grant', 'grant-1');

      expect(answer.status).toBe(200);
      expect(answer.body).toEqual({
        id: user.id,
        primaryEmail: email,
        isLinked: true,
      });
      // Not one word of the account at the provider
      expect(answer.text).not.toMatch(/sub-1|other@|hub/);
      expect(answer.headers['cache-control']).toBe('no-store');
    });

    it('tells it without an address and without Google', async () => {
      findUserById.mockResolvedValue({ ...user, primaryEmail: null });
      const { body } = await send('get', '/my-account');
      expect(body).toEqual({ id: user.id, isLinked: false });
    });

    it('tells it without an address that is not one mailbox', async () => {
      findUserById.mockResolvedValue({ ...user, primaryEmail: 'a@b.test,c@d.test' });
      const { body } = await send('get', '/my-account');
      expect(body).toEqual({ id: user.id, isLinked: false });
    });

    it.each(allowed)('answers 403 to the test account: %s', async (line) => {
      findUserById.mockResolvedValue({ ...user, customData: { testAccount: true } });
      const [method, path = ''] = line.split(' ');

      await expect(send(method === 'GET' ? 'get' : 'post', path, {})).resolves.toMatchObject(
        forbidden
      );
    });

    it.each([adminTenantId, 'other'])('answers 403 to everything in the tenant %s', async (id) => {
      const app = createRequest(createUserRouter(config, id));
      const answers = await Promise.all(
        allowed.map(async (line) => {
          const [method, path = ''] = line.split(' ');
          const answer: Answer = await app[method === 'GET' ? 'get' : 'post'](path).set(
            'authorization',
            'Bearer token'
          );
          return { status: answer.status, body: { code: answer.body.code } };
        })
      );

      expect(answers).toEqual(allowed.map(() => forbidden));
      expect(findUserById).not.toHaveBeenCalled();
      expect(attempts.start).not.toHaveBeenCalled();
      expect(attempts.findOpen).not.toHaveBeenCalled();
      expectNothingWritten();
    });

    it('is not there without the switch, and the APIs are those of upstream', async () => {
      const upstream = createUserRouter();
      // Of upstream's own page, which asks for more
      findToken.mockResolvedValueOnce({
        ...accessToken,
        scopes: new Set(['openid', UserScope.Identities]),
      });
      const answer: Answer = await createRequest(upstream)
        .get('/my-account/mfa-settings')
        .set('authorization', 'Bearer token');

      expect({ status: answer.status, code: answer.body.code }).toEqual({
        status: 400,
        code: 'account_center.field_not_enabled',
      });
      expect(listRequests(createUserRouter(config)).slice().sort()).toEqual(
        [...listRequests(upstream), launchRequest, `${launchRequest}/redeem`].slice().sort()
      );
    });
  });

  describe('the hand-over', () => {
    it('gives the application a value for its own user, and no cache keeps it', async () => {
      findToken.mockResolvedValueOnce(websiteToken);
      const answer = await userRequest
        .post(launchPath)
        .set('authorization', 'Bearer token')
        .send({ purpose: 'google' });

      expect(answer.status).toBe(201);
      expect(answer.body).toEqual({ launch: 'made-up-launch' });
      expect(answer.headers['cache-control']).toBe('no-store');
      expect(launches.create).toHaveBeenCalledWith(user.id, 'google');
    });

    it('gives no value for something else, without a living token or with the gate closed', async () => {
      findToken.mockResolvedValue(websiteToken);
      const bodies: JsonObject[] = [{}, { purpose: 'github' }, { purpose: 'Google' }];
      for (const body of bodies) {
        await expect(askForLaunch(body)).resolves.toMatchObject({ status: 400 });
      }
      isGateOpen.mockResolvedValueOnce(false);
      await expect(askForLaunch()).resolves.toMatchObject(tryAgain);
      await expect(userRequest.post(launchPath).send({ purpose: 'google' })).resolves.toMatchObject(
        {
          status: 401,
        }
      );
      expect(launches.create).not.toHaveBeenCalled();
    });

    it('gives the page its grant for the value, and no cache keeps it', async () => {
      const answer = await userRequest
        .post(`${launchPath}/redeem`)
        .set('authorization', 'Bearer token')
        .send({ launch: 'launch-value' });

      expect(answer.status).toBe(200);
      expect(answer.body).toEqual({
        grant: 'made-up-grant',
        expiresAt: '2020-02-02T03:04:05.000Z',
      });
      expect(answer.headers['cache-control']).toBe('no-store');
      expect(launches.redeem).toHaveBeenCalledWith({
        userId: user.id,
        sessionUid: 'session-1',
        target: 'google',
        launch: 'launch-value',
      });
    });

    it.each<[Redeemed['result'], number, string]>([
      ['other_user', 403, 'user.account_link_other_user'],
      ['start_again', 403, 'user.account_link_start_again'],
      ['closed', 503, 'user.account_link_try_again'],
    ])('says %s without a word about an account', async (result, status, code) => {
      launches.redeem.mockResolvedValueOnce({ result } as Redeemed);
      const answer = await redeem();

      expect({ status: answer.status, code: answer.body.code }).toEqual({ status, code });
      expect(JSON.stringify(answer.body)).not.toMatch(/example\.test|grant|launch-value/);
      expect(answer.body).not.toHaveProperty('data');
    });

    it.each([
      ['no value', 'application/json', '{}'],
      ['an empty value', 'application/json', '{"launch":""}'],
      ['a value that is too long', 'application/json', JSON.stringify({ launch: 'x'.repeat(65) })],
      ['another type', 'application/json', '{"launch":{"a":1}}'],
      ['a broken body', 'application/json', '{"launch":'],
      [
        'a body that is too large',
        'application/json',
        JSON.stringify({ a: 'x'.repeat(2_000_000) }),
      ],
      ['a text', 'text/plain', 'launch-value'],
      ['nothing at all', 'application/json', ''],
    ])(
      'hands in %s as well, so that the older grants of the session end',
      async (_, type, body) => {
        launches.redeem.mockResolvedValueOnce({ result: 'start_again' });
        const answer: Answer = await userRequest
          .post(`${launchPath}/redeem`)
          .set('authorization', 'Bearer token')
          .set('content-type', type)
          .send(body);

        expect({ status: answer.status, body: { code: answer.body.code } }).toEqual(startAgain);
        expect(launches.redeem.mock.calls).toEqual([
          [{ userId: user.id, sessionUid: 'session-1', target: 'google', launch: '' }],
        ]);
      }
    );

    it('takes no value without a session', async () => {
      findToken.mockResolvedValueOnce({ ...accessToken, sessionUid: undefined });
      await expect(redeem()).resolves.toMatchObject(forbidden);
      expect(launches.redeem).not.toHaveBeenCalled();
    });
  });

  describe('every step', () => {
    const everyStep = Object.entries(steps).map(
      ([name, step]) => [name, async () => step()] as const
    );

    it.each(everyStep)('%s needs an application of the tenant', async (_, step) => {
      assertFirstPartyClient.mockRejectedValueOnce(
        new RequestError({ code: 'auth.third_party_application_forbidden', status: 403 })
      );
      await expect(step()).resolves.toMatchObject({
        status: 403,
        body: { code: 'auth.third_party_application_forbidden' },
      });
    });

    it.each(everyStep.slice(1))('%s needs an open attempt', async (_, step) => {
      attempts.findOpen.mockResolvedValueOnce(noAttempt);
      await expect(step()).resolves.toMatchObject(expired);
      // The attempt of this user in this session, nothing the request says
      expect(attempts.findOpen).toHaveBeenCalledWith(owner);
    });

    afterEach(() => {
      expect(attempts.start).not.toHaveBeenCalled();
      expect(attempts.commit).not.toHaveBeenCalled();
    });
  });

  describe('the code', () => {
    it('goes to the present email and starts the attempt', async () => {
      const { status, body } = await steps.sendCode();

      expect(status).toBe(201);
      expect(passcodes.createPasscode).toHaveBeenCalledWith(
        body.verificationRecordId,
        TemplateType.UserPermissionValidation,
        { email }
      );
      expect(passcodes.sendPasscode).toHaveBeenCalledTimes(1);
      expect(attempts.start).toHaveBeenCalledTimes(1);
      expect(attempts.start).toHaveBeenCalledWith({
        ...owner,
        id: expect.any(String) as string,
        email,
        codeRecord: {
          id: body.verificationRecordId,
          data: { ...codeData, verified: false },
        },
      });
    });

    it('does not go out to an address that is not one mailbox', async () => {
      const value = '"a,b"@example.test';
      findUserById.mockResolvedValue({ ...user, primaryEmail: value });

      await expect(steps.sendCode({ identifier: { type: 'email', value } })).resolves.toMatchObject(
        { status: 403 }
      );
      expect(passcodes.sendPasscode).not.toHaveBeenCalled();
      expect(attempts.start).not.toHaveBeenCalled();
    });

    it.each<[string, JsonObject, number]>([
      ['another address', { identifier: { type: 'email', value: 'x@example.test' } }, 403],
      ['a phone', { identifier: { type: 'phone', value: '1234567890' } }, 400],
      [
        'another template',
        { identifier: { type: 'email', value: email }, templateType: TemplateType.BindMfa },
        400,
      ],
    ])('does not go out for %s', async (_, body, status) => {
      await expect(steps.sendCode(body)).resolves.toMatchObject({ status });
      expect(passcodes.sendPasscode).not.toHaveBeenCalled();
      expect(attempts.start).not.toHaveBeenCalled();
    });

    it('does not go out when the user is connected or has no email', async () => {
      const connected = { ...user, identities: { google: { userId: 'first' } } };
      findUserById.mockResolvedValueOnce(connected).mockResolvedValueOnce(connected);
      await expect(steps.sendCode()).resolves.toMatchObject({
        status: 422,
        body: { code: 'user.social_provider_already_linked' },
      });

      const without = { ...user, primaryEmail: null };
      findUserById.mockResolvedValueOnce(without).mockResolvedValueOnce(without);
      await expect(steps.sendCode()).resolves.toMatchObject(forbidden);
      expect(passcodes.sendPasscode).not.toHaveBeenCalled();
    });

    it('does not go out while the gate is closed', async () => {
      isGateOpen.mockResolvedValueOnce(false);
      await expect(steps.sendCode()).resolves.toMatchObject(tryAgain);
      expect(passcodes.createPasscode).not.toHaveBeenCalled();
      expect(attempts.start).not.toHaveBeenCalled();
    });

    it('is checked for the record of the attempt only', async () => {
      await expect(steps.verifyCode({ verificationId: 'other' })).resolves.toMatchObject(expired);
      await expect(
        steps.verifyCode({ identifier: { type: 'email', value: 'x@example.test' } })
      ).resolves.toMatchObject(expired);
      attempts.findOpen.mockResolvedValueOnce(withCode);
      await expect(steps.verifyCode()).resolves.toMatchObject(expired);
      expect(passcodes.verifyPasscode).not.toHaveBeenCalled();

      await expect(steps.verifyCode()).resolves.toMatchObject({ status: 200 });
      expect(attempts.setCodeVerified).toHaveBeenCalledWith('event-1', user.id, {
        id: 'code-record',
        data: codeData,
      });
    });

    it('that is wrong leaves the attempt as it is', async () => {
      passcodes.verifyPasscode.mockRejectedValueOnce(
        new RequestError('verification_code.code_mismatch')
      );
      await expect(steps.verifyCode()).resolves.toMatchObject({ status: 400 });
      expect(attempts.setCodeVerified).not.toHaveBeenCalled();
    });
  });

  describe('the provider', () => {
    it('comes after the checked code', async () => {
      await expect(steps.startSocial()).resolves.toMatchObject(expired);
      expect(attempts.startSocial).not.toHaveBeenCalled();

      attempts.findOpen.mockResolvedValueOnce(withCode);
      const { status, body } = await steps.startSocial();
      expect({ status, uri: body.authorizationUri }).toEqual({
        status: 201,
        uri: 'https://provider.example.test/authorize',
      });
      expect(attempts.startSocial).toHaveBeenCalledWith('event-1', user.id, {
        id: body.verificationRecordId,
        data: socialData,
      });
    });

    it.each([
      ['another provider', connector('github')],
      ['another kind of connector', connector('google', ConnectorType.Email)],
    ])('is never %s', async (_, other) => {
      attempts.findOpen.mockResolvedValueOnce(withCode);
      getConnector.mockResolvedValueOnce(other);
      await expect(steps.startSocial()).resolves.toMatchObject(forbidden);
      expect(attempts.startSocial).not.toHaveBeenCalled();
    });

    it.each([
      'https://elsewhere.example.test/callback/google',
      `${origin}/callback/other`,
      `${origin}/callback/google/`,
      `${origin}/callback/google?next=x`,
      `${origin}/account`,
    ])('comes back to our own callback only, not to %s', async (uri) => {
      attempts.findOpen.mockResolvedValueOnce(withCode);
      await expect(steps.startSocial({ redirectUri: uri })).resolves.toMatchObject(forbidden);
      expect(attempts.startSocial).not.toHaveBeenCalled();
    });

    it.each<[string, AccountLinkAttempt, JsonObject, string?]>([
      ['without a checked code', { ...withRedirect, codeVerifiedAt: null }, {}],
      ['of another attempt', withRedirect, {}, 'code-record'],
      ['a second time', ready, {}],
      ['with another state', withRedirect, { state: 'state-2' }],
      ['with another callback', withRedirect, { redirectUri: `${origin}/account` }],
    ])('is not taken %s', async (_, present, connectorData, id = 'social-record') => {
      attempts.findOpen.mockResolvedValueOnce(present);
      await expect(steps.verifySocial(connectorData, id)).resolves.toMatchObject(expired);
      expect(getUserInfoWithOptionalTokenResponse).not.toHaveBeenCalled();
      expect(attempts.setSocialVerified).not.toHaveBeenCalled();
    });

    it('proves the account with the answer to the redirect, never with an ID token', async () => {
      await expect(
        send('post', '/verifications/social/verify', {
          verificationRecordId: 'social-record',
          connectorData: { credential: 'an ID token' },
        })
      ).resolves.toMatchObject({ status: 400 });

      attempts.findOpen.mockResolvedValueOnce(withRedirect);
      await expect(steps.verifySocial({ credential: 'an ID token' })).resolves.toMatchObject({
        status: 200,
      });
      expect(getUserInfoWithOptionalTokenResponse.mock.calls[0]?.[1]).toEqual({
        code: 'code',
        state: 'state-1',
        redirectUri,
      });
      expect(attempts.setSocialVerified).toHaveBeenCalledWith('event-1', user.id, {
        id: 'social-record',
        data: { ...socialData, socialUserInfo },
      });
    });
  });

  describe('the link', () => {
    it('is written with the grant of this request, and not by the API of upstream', async () => {
      attempts.findOpen.mockResolvedValueOnce(ready);
      await expect(steps.link()).resolves.toMatchObject({ status: 204 });

      expect(attempts.commit).toHaveBeenCalledWith({
        ...owner,
        id: 'event-1',
        socialVerificationId: 'social-record',
        readIdentity: expect.any(Function) as unknown,
      });
      expect(updateUserById).not.toHaveBeenCalled();
    });

    it.each<[string, () => Promise<unknown>]>([
      ['kept', async () => ({ id: 'secret-1' })],
      [
        'lost',
        async () => {
          throw new Error('no place for the tokens');
        },
      ],
    ])('stands when the tokens of the provider are %s', async (_, keep) => {
      attempts.findOpen.mockResolvedValueOnce({
        ...ready,
        socialVerificationId: 'record-with-tokens',
      });
      upsertSocialTokenSetSecret.mockImplementationOnce(keep);

      await expect(steps.link('record-with-tokens')).resolves.toMatchObject({ status: 204 });
      expect(attempts.commit).toHaveBeenCalledTimes(1);
      expect(upsertSocialTokenSetSecret).toHaveBeenCalledWith(user.id, {
        encryptedTokenSet,
        socialConnectorRelationPayload: {
          connectorId: 'google',
          target: 'google',
          identityId: 'sub-1',
        },
      });
      expect(attempts.cleanUp).toHaveBeenCalledTimes(1);
    });

    it('keeps no tokens when the write is refused', async () => {
      attempts.findOpen.mockResolvedValueOnce({
        ...ready,
        socialVerificationId: 'record-with-tokens',
      });
      attempts.commit.mockRejectedValueOnce(
        new RequestError({ code: 'user.account_link_try_again', status: 503 })
      );
      await expect(steps.link('record-with-tokens')).resolves.toMatchObject(tryAgain);
      expect(upsertSocialTokenSetSecret).not.toHaveBeenCalled();
      expect(updateUserById).not.toHaveBeenCalled();
    });

    it.each<[string, AccountLinkAttempt, string?]>([
      ['the code', { ...ready, codeVerifiedAt: null }],
      ['the provider', { ...ready, socialVerifiedAt: null }],
      ['the address', { ...ready, email: null }],
      ['the proof of this attempt', ready, 'code-record'],
    ])('needs %s, also after a recent sign-in', async (_, present, id = 'social-record') => {
      // This token would do for every API of upstream
      findToken.mockResolvedValueOnce({
        ...accessToken,
        // @ts-expect-error -- what the token of a recent sign-in carries
        extra: { authenticationContext: { authTime: Math.floor(Date.now() / 1000), acr: 'x' } },
      });
      attempts.findOpen.mockResolvedValueOnce(present);
      await expect(steps.link(id)).resolves.toMatchObject(expired);
      expectNothingWritten();
    });

    it.each<[string, Partial<User>, string, number]>([
      [
        'has another email now',
        { primaryEmail: 'n@example.test' },
        'user.account_link_expired',
        403,
      ],
      [
        'is connected already',
        { identities: { google: { userId: 'first' } } },
        'user.social_provider_already_linked',
        422,
      ],
    ])('is refused before the write when the user %s', async (_, change, code, status) => {
      attempts.findOpen.mockResolvedValueOnce(ready);
      findUserById.mockResolvedValueOnce(user).mockResolvedValueOnce({ ...user, ...change });
      await expect(steps.link()).resolves.toMatchObject({ status, body: { code } });
      expectNothingWritten();
    });

    it('is refused before the write when the Google account opens another user', async () => {
      attempts.findOpen.mockResolvedValueOnce(ready);
      hasUserWithIdentity.mockResolvedValueOnce(true);
      const { status, body } = await steps.link();
      expect({ status, code: body.code, message: body.message }).toEqual({
        status: 422,
        code: 'user.account_link_refused',
        message: "This Google account can't be connected. Nothing was changed. Write to support.",
      });
      expect(JSON.stringify(body)).not.toMatch(/sub-1|example\.test/);
      expectNothingWritten();
    });

    it('takes the account only from two good proofs', async () => {
      attempts.findOpen.mockResolvedValueOnce(ready);
      await steps.link();
      const readIdentity = attempts.commit.mock.calls[0]?.[0].readIdentity;
      const social = { ...socialData, socialUserInfo };
      const good = { code: codeData, social, email };

      expect(readIdentity?.(good)).toEqual({ userId: 'sub-1', details: socialUserInfo });
      for (const wrong of [
        { code: { ...codeData, verified: false } },
        { code: { ...codeData, templateType: TemplateType.BindMfa } },
        { code: social },
        { email: 'x@example.test' },
        { social: socialData },
        { social: codeData },
      ]) {
        expect(() => readIdentity?.({ ...good, ...wrong })).toThrow(buildAccountLinkExpiredError());
      }
    });
  });
});
/* eslint-enable no-await-in-loop */
/* eslint-enable max-lines */
