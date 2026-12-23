import { ConnectorError, ConnectorErrorCodes } from '@logto/connector-kit';
import type * as Jose from 'jose';

import { mockedConfig } from './mock.js';

const getConfig = vi.fn().mockResolvedValue(mockedConfig);

const jwtVerify = vi.fn();
const createRemoteJWKSet = vi.fn();

vi.mock('jose', () => ({
  jwtVerify,
  createRemoteJWKSet,
}));

const jose = await vi.importActual<typeof Jose>('jose');
const { authorizationEndpoint, issuer } = await import('./constant.js');
const { default: createConnector } = await import('./index.js');

describe('getAuthorizationUri', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should get a valid uri by redirectUri and state', async () => {
    const connector = await createConnector({ getConfig });
    const setSession = vi.fn();
    const authorizationUri = await connector.getAuthorizationUri(
      {
        state: 'some_state',
        redirectUri: 'http://localhost:3000/callback',
        connectorId: 'some_connector_id',
        connectorFactoryId: 'some_connector_factory_id',
        jti: 'some_jti',
        headers: {},
      },
      setSession
    );

    const { origin, pathname, searchParams } = new URL(authorizationUri);
    expect(origin + pathname).toEqual(authorizationEndpoint);
    expect(searchParams.get('client_id')).toEqual('<client-id>');
    expect(searchParams.get('redirect_uri')).toEqual('http://localhost:3000/callback');
    expect(searchParams.get('state')).toEqual('some_state');
    expect(searchParams.get('response_type')).toEqual('code id_token');
    expect(searchParams.get('response_mode')).toEqual('form_post');
    expect(searchParams.get('scope')).toEqual('scope');
    expect(searchParams.has('nonce')).toBeTruthy();
  });

  it('should get a valid uri with custom scope', async () => {
    const connector = await createConnector({ getConfig });
    const setSession = vi.fn();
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
      setSession
    );

    const { origin, pathname, searchParams } = new URL(authorizationUri);
    expect(origin + pathname).toEqual(authorizationEndpoint);
    expect(searchParams.get('client_id')).toEqual('<client-id>');
    expect(searchParams.get('redirect_uri')).toEqual('http://localhost:3000/callback');
    expect(searchParams.get('state')).toEqual('some_state');
    expect(searchParams.get('response_type')).toEqual('code id_token');
    expect(searchParams.get('response_mode')).toEqual('form_post');
    expect(searchParams.get('scope')).toEqual('custom_scope');
    expect(searchParams.has('nonce')).toBeTruthy();
  });
});

describe('getUserInfo', () => {
  afterAll(() => {
    vi.clearAllMocks();
  });

  it('should get user info from id token payload', async () => {
    const userId = 'userId';
    jwtVerify.mockImplementationOnce(() => ({
      payload: { sub: userId, email: 'foo@bar.com', email_verified: true },
    }));
    const connector = await createConnector({ getConfig });
    const userInfo = await connector.getUserInfo({ id_token: 'idToken' }, vi.fn());
    expect(userInfo).toEqual({
      id: userId,
      email: 'foo@bar.com',
      rawData: { id_token: 'idToken' },
    });
  });

  it('should ignore unverified email', async () => {
    jwtVerify.mockImplementationOnce(() => ({
      payload: { sub: 'userId', email: 'foo@bar.com' },
    }));
    const connector = await createConnector({ getConfig });
    const userInfo = await connector.getUserInfo({ id_token: 'idToken' }, vi.fn());
    expect(userInfo).toEqual({ id: 'userId', rawData: { id_token: 'idToken' } });
  });

  it('should take the email from the ID token and the name from `user`', async () => {
    const userId = 'userId';
    const connector = await createConnector({ getConfig });
    jwtVerify.mockImplementationOnce(() => ({
      payload: { sub: userId, email: 'foo@bar.com', email_verified: true },
    }));
    const userInfo = await connector.getUserInfo(
      {
        id_token: 'idToken',
        user: JSON.stringify({
          email: 'foo2@bar.com',
          name: { firstName: 'foo', lastName: 'bar' },
        }),
      },
      vi.fn()
    );
    expect(userInfo).toEqual({
      id: userId,
      email: 'foo@bar.com',
      name: 'foo bar',
      rawData: {
        id_token: 'idToken',
        user: JSON.stringify({
          email: 'foo2@bar.com',
          name: { firstName: 'foo', lastName: 'bar' },
        }),
      },
    });
  });

  it('should take the email from the ID token if `email_verified` is "true"', async () => {
    jwtVerify.mockImplementationOnce(() => ({
      payload: { sub: 'userId', email: 'foo@bar.com', email_verified: 'true' },
    }));
    const connector = await createConnector({ getConfig });
    const userInfo = await connector.getUserInfo({ id_token: 'idToken' }, vi.fn());
    expect(userInfo).toEqual({
      id: 'userId',
      email: 'foo@bar.com',
      rawData: { id_token: 'idToken' },
    });
  });

  it.each([false, 'false'])(
    'should return no email when `email_verified` is %j',
    async (emailVerified) => {
      jwtVerify.mockImplementationOnce(() => ({
        payload: { sub: 'userId', email: 'foo@bar.com', email_verified: emailVerified },
      }));
      const connector = await createConnector({ getConfig });
      const data = { id_token: 'idToken', user: JSON.stringify({ email: 'foo2@bar.com' }) };
      const userInfo = await connector.getUserInfo(data, vi.fn());
      expect(userInfo).toEqual({ id: 'userId', rawData: data });
    }
  );

  it('should ignore `user.email` when the ID token has no email', async () => {
    jwtVerify.mockImplementationOnce(() => ({
      payload: { sub: 'userId', email_verified: true },
    }));
    const connector = await createConnector({ getConfig });
    const data = { id_token: 'idToken', user: JSON.stringify({ email: 'foo2@bar.com' }) };
    const userInfo = await connector.getUserInfo(data, vi.fn());
    expect(userInfo).toEqual({ id: 'userId', rawData: data });
  });

  it('should throw if id token is missing', async () => {
    const connector = await createConnector({ getConfig });
    await expect(connector.getUserInfo({}, vi.fn())).rejects.toStrictEqual(
      new ConnectorError(ConnectorErrorCodes.General, '{}')
    );
  });

  it('should throw if verify id token failed', async () => {
    jwtVerify.mockImplementationOnce(() => {
      throw new Error('jwtVerify failed');
    });
    const connector = await createConnector({ getConfig });
    await expect(connector.getUserInfo({ id_token: 'id_token' }, vi.fn())).rejects.toStrictEqual(
      new ConnectorError(ConnectorErrorCodes.SocialIdTokenInvalid)
    );
  });

  it('should throw if the id token payload does not contains sub', async () => {
    jwtVerify.mockImplementationOnce(() => ({
      payload: { iat: 123_456 },
    }));
    const connector = await createConnector({ getConfig });
    await expect(connector.getUserInfo({ id_token: 'id_token' }, vi.fn())).rejects.toStrictEqual(
      new ConnectorError(ConnectorErrorCodes.SocialIdTokenInvalid)
    );
  });
});

// Sign real tokens and verify them with jose, so the `aud` check itself is under test.
const { privateKey, publicKey } = await jose.generateKeyPair('RS256');
const jwks = jose.createLocalJWKSet({
  keys: [{ ...(await jose.exportJWK(publicKey)), kid: 'test', alg: 'RS256' }],
});

const signIdToken = async (audience: string) =>
  new jose.SignJWT({ email: 'foo@bar.com', email_verified: true })
    .setProtectedHeader({ alg: 'RS256', kid: 'test' })
    .setIssuer(issuer)
    .setSubject('userId')
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey);

const getUserInfoWith = async (config: Record<string, unknown>, audience: string) => {
  const connector = await createConnector({ getConfig: vi.fn().mockResolvedValue(config) });
  return connector.getUserInfo({ id_token: await signIdToken(audience) }, vi.fn());
};

describe('ID token audience', () => {
  const clientId = 'com.example.web';
  const bundleId = 'com.example.ios';

  beforeEach(() => {
    createRemoteJWKSet.mockReturnValue(jwks);
    jwtVerify.mockImplementation(jose.jwtVerify);
  });

  afterEach(() => {
    jwtVerify.mockReset();
    createRemoteJWKSet.mockReset();
  });

  it.each([
    ['without `clientIds`', {}],
    ['with empty `clientIds`', { clientIds: [] }],
    ['with `clientIds` saved as `{}` by the console', { clientIds: {} }],
    ['with `clientIds`', { clientIds: [bundleId] }],
  ])('should accept `aud` equal to `clientId` %s', async (_, extra) => {
    await expect(getUserInfoWith({ clientId, ...extra }, clientId)).resolves.toMatchObject({
      id: 'userId',
      email: 'foo@bar.com',
    });
  });

  it('should accept `aud` listed in `clientIds`', async () => {
    await expect(
      getUserInfoWith({ clientId, clientIds: ['com.example.other', bundleId] }, bundleId)
    ).resolves.toMatchObject({ id: 'userId', email: 'foo@bar.com' });
  });

  it.each([
    ['without `clientIds`', {}],
    ['with empty `clientIds`', { clientIds: [] }],
    ['with `clientIds` saved as `{}` by the console', { clientIds: {} }],
    ['with `clientIds` that do not list it', { clientIds: ['com.example.other'] }],
  ])('should reject `aud` that is not listed %s', async (_, extra) => {
    await expect(getUserInfoWith({ clientId, ...extra }, bundleId)).rejects.toStrictEqual(
      new ConnectorError(ConnectorErrorCodes.SocialIdTokenInvalid)
    );
  });

  it('should reject a token signed by another key even if `aud` is listed', async () => {
    const other = await jose.generateKeyPair('RS256');
    const idToken = await new jose.SignJWT({})
      .setProtectedHeader({ alg: 'RS256', kid: 'test' })
      .setIssuer(issuer)
      .setSubject('userId')
      .setAudience(bundleId)
      .setExpirationTime('5m')
      .sign(other.privateKey);
    const connector = await createConnector({
      getConfig: vi.fn().mockResolvedValue({ clientId, clientIds: [bundleId] }),
    });
    await expect(connector.getUserInfo({ id_token: idToken }, vi.fn())).rejects.toStrictEqual(
      new ConnectorError(ConnectorErrorCodes.SocialIdTokenInvalid)
    );
  });

  it('should keep using `clientId` for the authorization URI', async () => {
    const connector = await createConnector({
      getConfig: vi.fn().mockResolvedValue({ clientId, clientIds: [bundleId] }),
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
