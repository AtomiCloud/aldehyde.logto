import nock from 'nock';

import { ConnectorError, ConnectorErrorCodes } from '@logto/connector-kit';
import type * as Jose from 'jose';

import { mockedConfig } from './mock.js';

const getConfig = vi.fn().mockResolvedValue(mockedConfig);

const mockedJwks = {
  getSigningKey: vi.fn().mockResolvedValue({
    publicKey: 'publicKey',
  }),
};
const mockedPayload = {
  sub: '1234567890',
  name: 'John Wick',
  given_name: 'John',
  family_name: 'Wick',
  email: 'john@silverhand.io',
  email_verified: true,
  picture: 'https://example.com/image.jpg',
};
const createRemoteJWKSet = vi.fn().mockReturnValue(mockedJwks);
const jwtVerify = vi.fn().mockResolvedValue({ payload: mockedPayload });

vi.mock('jose', () => ({
  createRemoteJWKSet,
  jwtVerify,
}));

const jose = await vi.importActual<typeof Jose>('jose');
const { accessTokenEndpoint, authorizationEndpoint, userInfoEndpoint } = await import(
  './constant.js'
);
const { default: createConnector, getAccessToken } = await import('./index.js');

describe('google connector', () => {
  describe('getAuthorizationUri', () => {
    afterEach(() => {
      vi.clearAllMocks();
    });

    it('should get a valid authorizationUri with redirectUri and state', async () => {
      const connector = await createConnector({ getConfig });
      const authorizationUri = await connector.getAuthorizationUri(
        {
          state: 'some_state',
          redirectUri: 'http://localhost:3000/callback',
          connectorId: 'some_connector_id',
          connectorFactoryId: 'some_connector_factory_id',
          jti: 'some_jti',
          headers: {},
        },
        vi.fn()
      );
      expect(authorizationUri).toEqual(
        `${authorizationEndpoint}?client_id=%3Cclient-id%3E&redirect_uri=http%3A%2F%2Flocalhost%3A3000%2Fcallback&response_type=code&state=some_state&scope=openid+profile+email`
      );
    });

    it('should get a valid authorizationUri with custom scope', async () => {
      const connector = await createConnector({ getConfig });
      const authorizationUri = await connector.getAuthorizationUri(
        {
          state: 'some_state',
          redirectUri: 'http://localhost:3000/callback',
          scope: 'custom_scope',
          connectorId: 'some_connector_id',
          connectorFactoryId: 'some_connector_factory_id',
          jti: 'some_jti',
          headers: {},
        },
        vi.fn()
      );
      expect(authorizationUri).toEqual(
        `${authorizationEndpoint}?client_id=%3Cclient-id%3E&redirect_uri=http%3A%2F%2Flocalhost%3A3000%2Fcallback&response_type=code&state=some_state&scope=custom_scope`
      );
    });
  });

  describe('getAccessToken', () => {
    afterEach(() => {
      nock.cleanAll();
      vi.clearAllMocks();
    });

    it('should get an accessToken by exchanging with code', async () => {
      nock(accessTokenEndpoint).post('').reply(200, {
        access_token: 'access_token',
        scope: 'scope',
        token_type: 'token_type',
      });
      const { access_token: accessToken } = await getAccessToken(mockedConfig, {
        code: 'code',
        redirectUri: 'dummyRedirectUri',
      });
      expect(accessToken).toEqual('access_token');
    });

    it('throws SocialAuthCodeInvalid error if accessToken not found in response', async () => {
      nock(accessTokenEndpoint)
        .post('')
        .reply(200, { access_token: '', scope: 'scope', token_type: 'token_type' });
      await expect(
        getAccessToken(mockedConfig, { code: 'code', redirectUri: 'dummyRedirectUri' })
      ).rejects.toStrictEqual(new ConnectorError(ConnectorErrorCodes.SocialAuthCodeInvalid));
    });
  });

  describe('getUserInfo', () => {
    beforeEach(() => {
      nock(accessTokenEndpoint).post('').reply(200, {
        access_token: 'access_token',
        scope: 'scope',
        token_type: 'token_type',
      });
    });

    afterEach(() => {
      nock.cleanAll();
      vi.clearAllMocks();
    });

    it('should get valid SocialUserInfo', async () => {
      const jsonResponse = Object.freeze({
        sub: '1234567890',
        name: 'monalisa octocat',
        given_name: 'monalisa',
        family_name: 'octocat',
        picture: 'https://github.com/images/error/octocat_happy.gif',
        email: 'octocat@google.com',
        email_verified: true,
        locale: 'en',
      });
      nock(userInfoEndpoint).post('').reply(200, jsonResponse);
      const connector = await createConnector({ getConfig });
      const socialUserInfo = await connector.getUserInfo(
        {
          code: 'code',
          redirectUri: 'redirectUri',
        },
        vi.fn()
      );
      expect(socialUserInfo).toStrictEqual({
        id: '1234567890',
        avatar: 'https://github.com/images/error/octocat_happy.gif',
        name: 'monalisa octocat',
        email: 'octocat@google.com',
        rawData: jsonResponse,
      });
    });

    it('should be able to decode ID token from Google One Tap', async () => {
      const connector = await createConnector({ getConfig });
      const socialUserInfo = await connector.getUserInfo(
        {
          credential: 'credential',
        },
        vi.fn()
      );
      expect(socialUserInfo).toStrictEqual({
        id: '1234567890',
        avatar: 'https://example.com/image.jpg',
        name: 'John Wick',
        email: 'john@silverhand.io',
        rawData: {
          sub: '1234567890',
          name: 'John Wick',
          given_name: 'John',
          family_name: 'Wick',
          email: 'john@silverhand.io',
          email_verified: true,
          picture: 'https://example.com/image.jpg',
        },
      });
    });

    it('throws SocialAccessTokenInvalid error if remote response code is 401', async () => {
      nock(userInfoEndpoint).post('').reply(401);
      const connector = await createConnector({ getConfig });
      await expect(
        connector.getUserInfo({ code: 'code', redirectUri: '' }, vi.fn())
      ).rejects.toStrictEqual(new ConnectorError(ConnectorErrorCodes.SocialAccessTokenInvalid));
    });

    it('throws General error', async () => {
      nock(userInfoEndpoint).post('').reply(200, {
        sub: '1234567890',
        name: 'monalisa octocat',
        given_name: 'monalisa',
        family_name: 'octocat',
        picture: 'https://github.com/images/error/octocat_happy.gif',
        email: 'octocat@google.com',
        email_verified: true,
        locale: 'en',
      });
      const connector = await createConnector({ getConfig });
      await expect(
        connector.getUserInfo(
          {
            error: 'general_error',
            error_description: 'General error encountered.',
          },
          vi.fn()
        )
      ).rejects.toStrictEqual(
        new ConnectorError(
          ConnectorErrorCodes.General,
          '{"error":"general_error","error_description":"General error encountered."}'
        )
      );
    });

    it('throws unrecognized error', async () => {
      nock(userInfoEndpoint).post('').reply(500);
      const connector = await createConnector({ getConfig });
      await expect(
        connector.getUserInfo({ code: 'code', redirectUri: '' }, vi.fn())
      ).rejects.toThrow();
    });
  });
});

// Sign real tokens and verify them with jose, so the `aud` check itself is under test.
const { privateKey, publicKey } = await jose.generateKeyPair('RS256');
const jwks = jose.createLocalJWKSet({
  keys: [{ ...(await jose.exportJWK(publicKey)), kid: 'test', alg: 'RS256' }],
});

const signIdToken = async (audience: string, key: CryptoKey = privateKey) =>
  new jose.SignJWT({ email: 'foo@bar.com', email_verified: true })
    .setProtectedHeader({ alg: 'RS256', kid: 'test' })
    .setIssuer('https://accounts.google.com')
    .setSubject('userId')
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(key);

const getUserInfoWith = async (
  config: Record<string, unknown>,
  audience: string,
  key?: CryptoKey
) => {
  const connector = await createConnector({ getConfig: vi.fn().mockResolvedValue(config) });
  return connector.getUserInfo({ credential: await signIdToken(audience, key) }, vi.fn());
};

describe('ID token audience', () => {
  const clientId = 'web.apps.googleusercontent.com';
  const iosClientId = 'ios.apps.googleusercontent.com';
  const config = { clientId, clientSecret: 'secret' };

  beforeEach(() => {
    createRemoteJWKSet.mockReturnValue(jwks);
    jwtVerify.mockImplementation(jose.jwtVerify);
  });

  afterEach(() => {
    createRemoteJWKSet.mockReset().mockReturnValue(mockedJwks);
    jwtVerify.mockReset().mockResolvedValue({ payload: mockedPayload });
  });

  it.each([
    ['without `clientIds`', {}],
    ['with empty `clientIds`', { clientIds: [] }],
    ['with `clientIds` saved as `{}` by the console', { clientIds: {} }],
    ['with `clientIds`', { clientIds: [iosClientId] }],
  ])('should accept `aud` equal to `clientId` %s', async (_, extra) => {
    await expect(getUserInfoWith({ ...config, ...extra }, clientId)).resolves.toMatchObject({
      id: 'userId',
      email: 'foo@bar.com',
    });
  });

  it('should accept `aud` listed in `clientIds`', async () => {
    await expect(
      getUserInfoWith(
        { ...config, clientIds: ['android.apps.googleusercontent.com', iosClientId] },
        iosClientId
      )
    ).resolves.toMatchObject({ id: 'userId', email: 'foo@bar.com' });
  });

  it.each([
    ['without `clientIds`', {}],
    ['with empty `clientIds`', { clientIds: [] }],
    ['with `clientIds` saved as `{}` by the console', { clientIds: {} }],
    ['with `clientIds` that do not list it', { clientIds: ['android.apps.googleusercontent.com'] }],
  ])('should reject `aud` that is not listed %s', async (_, extra) => {
    await expect(getUserInfoWith({ ...config, ...extra }, iosClientId)).rejects.toThrow(
      'unexpected "aud" claim value'
    );
  });

  it('should reject a token signed by another key even if `aud` is listed', async () => {
    const other = await jose.generateKeyPair('RS256');
    await expect(
      getUserInfoWith({ ...config, clientIds: [iosClientId] }, iosClientId, other.privateKey)
    ).rejects.toThrow('signature verification failed');
  });

  it('should keep using `clientId` for the authorization URI', async () => {
    const connector = await createConnector({
      getConfig: vi.fn().mockResolvedValue({ ...config, clientIds: [iosClientId] }),
    });
    const authorizationUri = await connector.getAuthorizationUri(
      {
        state: 'some_state',
        redirectUri: 'http://localhost:3000/callback',
        connectorId: 'some_connector_id',
        connectorFactoryId: 'some_connector_factory_id',
        jti: 'some_jti',
        headers: {},
      },
      vi.fn()
    );
    expect(new URL(authorizationUri).searchParams.get('client_id')).toEqual(clientId);
  });
});
