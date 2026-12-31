/* eslint-disable max-lines -- every answer that this one page can get, in one place */
import { useLogto } from '@logto/react';
import { accountCenterSocialStatePrefix, ConnectorPlatform } from '@logto/schemas';
import { act, fireEvent, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { HTTPError, TimeoutError, type NormalizedOptions } from 'ky';
import { type ReactNode } from 'react';

import { Main } from '@ac/App';
import type { PageContextType } from '@ac/Providers/PageContextProvider/PageContext';
import ReauthPromptProvider from '@ac/Providers/ReauthPromptProvider';
import renderWithPageContext, {
  mockSignInExperienceSettings,
  mockUserInfo,
} from '@ac/__mocks__/RenderWithPageContext';
import { getHandedOverUser, redeemAccountLinkLaunch } from '@ac/apis/account-link';
import {
  createSocialVerification,
  linkSocialIdentity,
  verifySocialVerification,
} from '@ac/apis/social';
import { sendEmailVerificationCode, verifyEmailVerificationCode } from '@ac/apis/verification';
import { handleAccountCenterRoute } from '@ac/utils/account-center-route';
import { accountLinkGrant, accountLinkLaunch } from '@ac/utils/account-link-launch';
import { accountStorage, sessionStorage as accountSession } from '@ac/utils/session-storage';

jest.mock('@logto/react', () => ({
  __esModule: true,
  Prompt: { None: 'none', Login: 'login' },
  ReservedScope: {},
  UserScope: {},
  LogtoProvider: ({ children }: { readonly children: ReactNode }) => children,
  useLogto: jest.fn(),
  useHandleSignInCallback: jest.fn(() => ({ error: undefined })),
}));
jest.mock('@ac/apis/account-link', () => ({
  getHandedOverUser: jest.fn(),
  redeemAccountLinkLaunch: jest.fn(),
}));
jest.mock('@ac/apis/social', () => ({
  createSocialVerification: jest.fn(),
  linkSocialIdentity: jest.fn(),
  verifySocialVerification: jest.fn(),
}));
jest.mock('@ac/apis/verification', () => ({
  sendEmailVerificationCode: jest.fn(),
  verifyEmailVerificationCode: jest.fn(),
}));
jest.mock('@ac/components/GlobalLoading', () => () => <div>Global loading</div>);

const returnUrl = 'https://app.example.test/profile';
const email = 'somebody@example.test';
const signIn = jest.fn();
const signOut = jest.fn();
const mockUser = { id: 'user-1', primaryEmail: email, isLinked: false };
const replace = jest.fn();
const assign = jest.fn();
const expiresAt = new Date(Date.now() + 600_000).toISOString();

const buildError = (status: number, code?: string, message = code) =>
  new HTTPError(
    { status, json: async () => ({ code, message }) } as unknown as Response,

    {} as Request,

    {} as NormalizedOptions
  );

const open = (path: string, pageContext: Partial<PageContextType> = {}, isAuthenticated = true) => {
  const [pathname = '', search = ''] = path.split('?');
  // eslint-disable-next-line @silverhand/fp/no-mutating-methods
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: {
      pathname: `/account${pathname}`,
      search: search && `?${search}`,
      hash: '',
      origin: 'https://auth.example.test',
      assign,
      replace,
    },
  });
  jest.mocked(useLogto).mockReturnValue({
    isAuthenticated,
    isLoading: false,
    signIn,
    signOut,
    getAccessToken: async () => 'token',
  } as unknown as ReturnType<typeof useLogto>);

  return renderWithPageContext(
    <ReauthPromptProvider>
      <Main />
    </ReauthPromptProvider>,
    { initialEntries: [path || '/'] },
    {
      pageContext: {
        experienceSettings: {
          ...mockSignInExperienceSettings,
          socialConnectors: ['google', 'github'].map((target) => ({
            id: `${target}-id`,
            target,
            platform: ConnectorPlatform.Universal,
            name: { en: target },
            logo: '',
            logoDark: null,
          })),
        },
        // The page reads the user itself, so this one must never show
        userInfo: { ...mockUserInfo, primaryEmail: 'cached@example.test', identities: {} },
        ...pageContext,
      },
    }
  );
};

const serverWords = 'Words of the server.';
/** Codes without words of the page. The last two are names that every object has. */
const unknownCodes = ['user.identity_already_in_use', 'constructor', '__proto__'];

/** Asks for a code and types it. */
const typeCode = async () => {
  jest
    .mocked(sendEmailVerificationCode)
    .mockResolvedValue({ verificationRecordId: 'code-record', expiresAt });
  const setToast = jest.fn();
  const view = open('/social/google-id', { setToast });
  fireEvent.click(
    await view.findByRole('button', { name: 'account_center.code_verification.send' })
  );
  const [first] = await view.findAllByRole('spinbutton');
  fireEvent.paste(first!, { clipboardData: { getData: () => '123123' } });
  return { ...view, setToast };
};

describe('the account center with ACCOUNT_LINK_ONLY', () => {
  const placeholder: unknown = Reflect.get(window, 'logtoSsr');

  beforeAll(() => {
    // Every browser has it, the one of the tests does not
    // eslint-disable-next-line @silverhand/fp/no-mutating-methods
    Object.defineProperty(globalThis, 'crypto', {
      configurable: true,
      value: { ...globalThis.crypto, randomUUID: () => '00000000-0000-0000-0000-000000000000' },
    });
  });

  beforeEach(() => {
    Reflect.set(window, 'logtoSsr', {
      accountLink: { target: 'google', returnUrl },
      signInExperience: {},
    });
    accountLinkGrant.set('grant-1');
    jest.mocked(getHandedOverUser).mockReset().mockResolvedValue(mockUser);
    jest
      .mocked(redeemAccountLinkLaunch)
      .mockReset()
      .mockResolvedValue({ grant: 'grant-2', expiresAt });
  });

  afterEach(() => {
    jest.clearAllMocks();
    window.sessionStorage.clear();
    Reflect.set(window, 'logtoSsr', placeholder);
  });

  it.each([
    '',
    '/security',
    '/profile',
    '/sessions',
    '/email',
    '/password',
    '/passkey/add',
    '/social/success',
    '/social/github-id',
    '/social/google-id/remove',
    '/social/google-id/change',
  ])('has nothing at %s', async (path) => {
    const { findByText, queryByText } = open(path);

    await findByText('account_center.home.title');
    expect(queryByText(email)).toBeNull();
    expect(signIn).not.toHaveBeenCalled();
  });

  it('asks for a sign-in only for the page of the act', () => {
    open('/security', {}, false);
    expect(signIn).not.toHaveBeenCalled();
    open('/social/google-id', {}, false);
    expect(signIn).toHaveBeenCalledTimes(1);
  });

  it('has nothing for a user whom the server refuses, and does not sign in again and again', async () => {
    jest.mocked(getHandedOverUser).mockRejectedValue(buildError(403, 'auth.forbidden'));
    const { findByText } = open('/social/google-id');

    await findByText('account_center.home.title');
    expect(getHandedOverUser).toHaveBeenCalledTimes(1);
    expect(signIn).not.toHaveBeenCalled();
  });

  it.each<[string, Error, string]>([
    ['an error of the server', buildError(500, 'entity.unknown', serverWords), 'try_again'],
    ['a network that is away', new TypeError('Failed to fetch'), 'try_again'],
    ['no answer in time', new TimeoutError({} as Request), 'try_again'],
    ['a dead token', buildError(401, 'auth.unauthorized', serverWords), 'start_again'],
    ['a dead grant', buildError(403, 'user.account_link_start_again', serverWords), 'start_again'],
  ])(
    'shows an error and the way back after %s, and does not load for ever',
    async (_, error, words) => {
      jest.mocked(getHandedOverUser).mockRejectedValue(error);
      const { findByText, queryByText, getByRole } = open('/social/google-id');

      await findByText(`account_center.connect.${words}`);
      expect(queryByText(serverWords)).toBeNull();
      // It would fail once more after a sign-in, and so on
      expect(getHandedOverUser).toHaveBeenCalledTimes(1);
      expect(signIn).not.toHaveBeenCalled();
      fireEvent.click(getByRole('button', { name: 'action.back' }));
      expect(replace).toHaveBeenCalledWith(returnUrl);
    }
  );

  it('says it to a user without an email, and shows no button', async () => {
    jest.mocked(getHandedOverUser).mockResolvedValue({ id: mockUser.id, isLinked: false });
    const { findByText, queryByRole } = open('/social/google-id');

    await findByText('account_center.connect.no_email');
    expect(queryByRole('button')).toBeNull();
  });

  it('leaves at once when the user is connected', async () => {
    jest.mocked(getHandedOverUser).mockResolvedValue({ ...mockUser, isLinked: true });
    open('/social/google-id');
    await waitFor(() => {
      expect(replace).toHaveBeenCalledWith(returnUrl);
    });
  });

  describe('the user who was handed over', () => {
    const tokenKeys = ['idToken', 'refreshToken', 'accessToken'].map(
      (key) => `logto:account-center:${key}`
    );
    const replaceState = jest.spyOn(window.history, 'replaceState').mockImplementation();

    /** The page loads with this fragment, and everything of an earlier visit is still there. */
    const load = (hash: string) => {
      open('/social/google-id?ui_locales=zh-CN&login_hint=other%40example.test', {}, false);
      Reflect.set(window.location, 'hash', hash);
      window.sessionStorage.setItem('logto:account-center:login-hint', 'before@example.test');
      for (const key of tokenKeys) {
        window.localStorage.setItem(key, 'of-an-earlier-user');
      }
      signIn.mockClear();
      replaceState.mockClear();
      handleAccountCenterRoute();
    };

    afterEach(() => {
      window.localStorage.clear();
    });

    it('comes with a value that leaves the address at once, and nothing of before stays', () => {
      load('#launch=launch-1');

      expect(replaceState).toHaveBeenCalledTimes(1);
      const address = replaceState.mock.calls[0]?.[2];
      expect(address).toBe(
        '/account/social/google-id?ui_locales=zh-CN&login_hint=other%40example.test'
      );
      expect(accountLinkGrant.get()).toBeUndefined();
      expect(tokenKeys.map((key) => window.localStorage.getItem(key))).toEqual([null, null, null]);
      expect(accountSession.getLoginHint()).toBeUndefined();
      expect(accountLinkLaunch.use()).toBe('launch-1');
      expect(accountLinkLaunch.use()).toBeUndefined();
    });

    it('goes on after the sign-in of the page, which brings no value', () => {
      load('');

      expect(replaceState).not.toHaveBeenCalled();
      expect(accountLinkGrant.get()).toBe('grant-1');
      expect(window.localStorage.getItem(tokenKeys[0] ?? '')).toBe('of-an-earlier-user');
      // Nobody is suggested to the sign-in, whatever the address says
      expect(accountSession.getLoginHint()).not.toBe('other@example.test');
    });

    it('is not known without the switch', () => {
      Reflect.set(window, 'logtoSsr', { signInExperience: {} });
      load('#launch=launch-1');

      expect(replaceState).not.toHaveBeenCalled();
      expect(accountLinkLaunch.has()).toBe(false);
      expect(window.localStorage.getItem(tokenKeys[0] ?? '')).toBe('of-an-earlier-user');
    });

    it('is asked for before a sign-in: without a value nobody signs in here', () => {
      window.sessionStorage.clear();
      const { queryByText, getByRole } = open('/social/google-id', {}, false);

      expect(queryByText('account_center.connect.start_again')).not.toBeNull();
      expect(signIn).not.toHaveBeenCalled();
      fireEvent.click(getByRole('button', { name: 'action.back' }));
      expect(replace).toHaveBeenCalledWith(returnUrl);
    });

    it('is not read without a value, also when somebody is signed in here', async () => {
      window.sessionStorage.clear();
      const { queryByText } = open('/social/google-id');

      expect(queryByText('account_center.connect.start_again')).not.toBeNull();
      expect(queryByText(/example\.test/)).toBeNull();
      // A question would come a moment later, after the token
      await act(async () => {
        await new Promise((resolve) => {
          setTimeout(resolve, 50);
        });
      });
      expect(getHandedOverUser).not.toHaveBeenCalled();
      expect(redeemAccountLinkLaunch).not.toHaveBeenCalled();
    });

    it('is handed in once, and read only with the grant for it', async () => {
      load('#launch=launch-1');
      jest.mocked(getHandedOverUser).mockImplementation(async () => {
        expect(accountLinkGrant.get()).toBe('grant-2');
        return mockUser;
      });
      const { findByRole } = open('/social/google-id');

      await findByRole('button', { name: 'account_center.code_verification.send' });
      expect(redeemAccountLinkLaunch).toHaveBeenCalledTimes(1);
      expect(redeemAccountLinkLaunch).toHaveBeenCalledWith('token', 'launch-1');
      expect(getHandedOverUser).toHaveBeenCalledTimes(1);
      expect(accountLinkLaunch.has()).toBe(false);
    });

    it.each([
      ['user.account_link_start_again', 403, 'start_again'],
      ['user.account_link_try_again', 503, 'try_again'],
      ['constructor', 422, 'try_again'],
    ])('stops when the value is refused: %s', async (code, status, words) => {
      load('#launch=launch-1');
      jest.mocked(redeemAccountLinkLaunch).mockRejectedValue(buildError(status, code, serverWords));
      const { findByText, queryByText, queryByRole } = open('/social/google-id');

      await findByText(`account_center.connect.${words}`);
      expect(queryByText(serverWords)).toBeNull();
      expect(queryByRole('button', { name: 'account_center.page.sign_out' })).toBeNull();
      expect(getHandedOverUser).not.toHaveBeenCalled();
      expect(accountLinkGrant.get()).toBeUndefined();
    });

    it('is another one than the user of this page: the way out is to sign out', async () => {
      load('#launch=launch-1');
      jest
        .mocked(redeemAccountLinkLaunch)
        .mockRejectedValue(buildError(403, 'user.account_link_other_user', serverWords));
      const { findByText, queryByText, getAllByRole, getByRole } = open('/social/google-id');

      await findByText('account_center.connect.other_user');
      // No address of anybody, and no other way
      expect(queryByText(/example\.test/)).toBeNull();
      expect(getAllByRole('button')).toHaveLength(1);
      expect(getHandedOverUser).not.toHaveBeenCalled();
      fireEvent.click(getByRole('button', { name: 'account_center.page.sign_out' }));
      expect(signOut).toHaveBeenCalledWith(returnUrl);
    });
  });

  it('never takes the address to return to from the URL', () => {
    open('/social/google-id?redirect=https%3A%2F%2Felsewhere.example.test');
    handleAccountCenterRoute();
    expect(accountSession.getPendingReturn()).toBeUndefined();
  });

  it('sends a code to the present email, checks it, and only then goes to the provider', async () => {
    jest
      .mocked(sendEmailVerificationCode)
      .mockResolvedValue({ verificationRecordId: 'code-record', expiresAt });
    jest
      .mocked(verifyEmailVerificationCode)
      .mockResolvedValue({ verificationRecordId: 'code-record' });
    jest.mocked(createSocialVerification).mockResolvedValue({
      verificationRecordId: 'social-record',
      authorizationUri: 'https://provider.example.test',
      expiresAt,
    });
    const { findByRole, findAllByRole } = open('/social/google-id');
    const send = await findByRole('button', { name: 'account_center.code_verification.send' });
    expect(sendEmailVerificationCode).not.toHaveBeenCalled();

    fireEvent.click(send);
    const [first] = await findAllByRole('spinbutton');
    expect(sendEmailVerificationCode).toHaveBeenCalledWith('token', email);
    expect(createSocialVerification).not.toHaveBeenCalled();
    fireEvent.paste(first!, { clipboardData: { getData: () => '123123' } });

    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith('https://provider.example.test');
    });
    expect(verifyEmailVerificationCode).toHaveBeenCalledWith('token', {
      verificationRecordId: 'code-record',
      code: '123123',
      email,
    });
    const [[, payload] = []] = jest.mocked(createSocialVerification).mock.calls;
    expect(payload).toEqual({
      connectorId: 'google-id',
      state: expect.stringContaining(accountCenterSocialStatePrefix) as string,
      redirectUri: 'https://auth.example.test/callback/google-id',
    });
    expect(accountStorage.socialFlow.get('google-id')).toMatchObject({
      status: 'pending',
      verificationRecordId: 'social-record',
      state: payload?.state,
    });
  });

  describe('an error before the provider, in the language of the page', () => {
    it.each(['not_found', 'code_mismatch', 'expired', 'exceed_max_try'])(
      'a code that is not right: %s',
      async (code) => {
        jest
          .mocked(verifyEmailVerificationCode)
          .mockRejectedValueOnce(
            buildError(400, `verification_code.${code}`, 'Words of the server.')
          );
        const { findByText } = await typeCode();

        await findByText('account_center.verification.error_invalid_code');
      }
    );

    it.each(unknownCodes)('a code can not be checked, without words for it: %s', async (code) => {
      jest
        .mocked(verifyEmailVerificationCode)
        .mockRejectedValueOnce(buildError(422, code, serverWords));
      const { findByText, queryByText } = await typeCode();

      await findByText('account_center.connect.try_again');
      expect(queryByText(serverWords)).toBeNull();
    });

    it('the attempt is too old: it starts again', async () => {
      jest
        .mocked(verifyEmailVerificationCode)
        .mockRejectedValueOnce(
          buildError(403, 'user.account_link_expired', 'Words of the server.')
        );
      const { findByRole, setToast } = await typeCode();

      await findByRole('button', { name: 'account_center.code_verification.send' });
      expect(setToast).toHaveBeenCalledWith('account_center.connect.expired');
    });

    it.each<[string, string]>([
      ['user.account_link_expired', 'account_center.connect.expired'],
      ['user.account_link_try_again', 'account_center.connect.try_again'],
      ...unknownCodes.map((code): [string, string] => [code, 'account_center.connect.try_again']),
    ])('the provider can not be asked: %s', async (code, words) => {
      jest
        .mocked(verifyEmailVerificationCode)
        .mockResolvedValue({ verificationRecordId: 'code-record' });
      jest
        .mocked(createSocialVerification)
        .mockRejectedValueOnce(buildError(503, code, 'Words of the server.'));
      const { setToast } = await typeCode();

      await waitFor(() => {
        expect(setToast).toHaveBeenCalledWith(words);
      });
      expect(setToast).not.toHaveBeenCalledWith(serverWords);
      expect(assign).not.toHaveBeenCalled();
    });

    it.each(['user.account_link_try_again', ...unknownCodes])(
      'no code can be sent: %s',
      async (code) => {
        jest
          .mocked(sendEmailVerificationCode)
          .mockRejectedValueOnce(buildError(503, code, serverWords));
        const setToast = jest.fn();
        const { findByRole } = open('/social/google-id', { setToast });
        fireEvent.click(
          await findByRole('button', { name: 'account_center.code_verification.send' })
        );

        await waitFor(() => {
          expect(setToast).toHaveBeenCalledWith('account_center.connect.try_again');
        });
        expect(setToast).not.toHaveBeenCalledWith(serverWords);
      }
    );

    it.each(['user.account_link_try_again', ...unknownCodes])(
      'no second code can be sent: %s',
      async (code) => {
        // The button stands inside of the words
        const resend = 'account_center.code_verification.resend';
        i18next.addResource('en', 'translation', resend, '<a>Again</a>');
        jest.useFakeTimers();

        try {
          jest
            .mocked(sendEmailVerificationCode)
            .mockResolvedValueOnce({ verificationRecordId: 'code-record', expiresAt })
            .mockRejectedValueOnce(buildError(429, code, serverWords));
          const setToast = jest.fn();
          const { getByRole, findByRole, findAllByRole } = open('/social/google-id', { setToast });
          fireEvent.click(
            await findByRole('button', { name: 'account_center.code_verification.send' })
          );
          await findAllByRole('spinbutton');
          act(() => {
            jest.advanceTimersByTime(61_000);
          });
          fireEvent.click(getByRole('button', { name: 'Again' }));

          await waitFor(() => {
            expect(setToast).toHaveBeenCalledWith('account_center.connect.try_again');
          });
          expect(setToast).not.toHaveBeenCalledWith(serverWords);
        } finally {
          jest.useRealTimers();
          i18next.addResource('en', 'translation', resend, resend);
        }
      }
    );

    it('a dead token asks for a new sign-in, as everywhere else', async () => {
      jest
        .mocked(sendEmailVerificationCode)
        .mockRejectedValueOnce(buildError(401, 'auth.unauthorized', serverWords));
      const setToast = jest.fn();
      const { findByRole, findByText } = open('/social/google-id', { setToast });
      fireEvent.click(
        await findByRole('button', { name: 'account_center.code_verification.send' })
      );

      await findByText('error.invalid_session');
      expect(setToast).not.toHaveBeenCalled();
    });
  });

  it('keeps the language of the address through its own sign-in, and only through that', () => {
    open('/social/google-id?ui_locales=zh-CN', { userInfo: undefined }, false);
    handleAccountCenterRoute();
    expect(accountSession.getUiLocales()).toBe('zh-CN');

    // Back from the sign-in: the page loads anew, with the route to restore
    accountSession.setRouteRestore('/account/social/google-id');
    open('');
    handleAccountCenterRoute();
    expect(accountSession.getUiLocales()).toBe('zh-CN');

    // Opened again without a language
    open('/social/google-id');
    handleAccountCenterRoute();
    expect(accountSession.getUiLocales()).toBeUndefined();
  });

  describe('the way back', () => {
    const path = '/callback/social/google-id';

    beforeEach(() => {
      accountStorage.socialFlow.setPending('google-id', {
        verificationRecordId: 'social-record',
        expiresAt,
        state: 'state-1',
        mode: 'add',
      });
    });

    it('links and leaves', async () => {
      open(`${path}?state=state-1&code=code-1&credential=x`);

      await waitFor(() => {
        expect(replace).toHaveBeenCalledWith(returnUrl);
      });
      expect(verifySocialVerification).toHaveBeenCalledWith('token', {
        verificationRecordId: 'social-record',
        connectorData: {
          code: 'code-1',
          state: 'state-1',
          redirectUri: 'https://auth.example.test/callback/google-id',
        },
      });
      expect(linkSocialIdentity).toHaveBeenCalledWith('token', 'social-record');
    });

    it('leaves without a word after a cancel', () => {
      open(`${path}?state=state-1&error=access_denied`);
      expect(replace).toHaveBeenCalledWith(returnUrl);
      expect(verifySocialVerification).not.toHaveBeenCalled();
    });

    it('has its own words for a proof of the provider that comes too late', async () => {
      jest
        .mocked(verifySocialVerification)
        .mockRejectedValueOnce(
          buildError(403, 'user.account_link_expired', 'Words of the server.')
        );
      const { findByText } = open(`${path}?state=state-1&code=code-1`);

      await findByText('account_center.connect.expired');
      expect(linkSocialIdentity).not.toHaveBeenCalled();
    });

    it.each(unknownCodes)(
      'has its own words when the proof is refused with a code it does not know: %s',
      async (code) => {
        jest
          .mocked(verifySocialVerification)
          .mockRejectedValueOnce(buildError(422, code, serverWords));
        const { findByText, queryByText } = open(`${path}?state=state-1&code=code-1`);

        await findByText('account_center.connect.try_again');
        expect(queryByText(serverWords)).toBeNull();
        expect(linkSocialIdentity).not.toHaveBeenCalled();
      }
    );

    it('stops at another state', () => {
      const { queryByText } = open(`${path}?state=state-2&code=code-1`);
      expect(queryByText('error.invalid_connector_auth')).not.toBeNull();
      expect(verifySocialVerification).not.toHaveBeenCalled();
      expect(replace).not.toHaveBeenCalled();
    });

    it.each<[string, unknown]>([
      ['the answer is lost', new TypeError('Failed to fetch')],

      ['the answer takes too long', new TimeoutError({} as Request)],
      ['the server fails', buildError(500, 'entity.unknown', 'Nothing was changed.')],
      ['something in between answers', buildError(504, '', '')],
      [
        'something in between answers with a text',
        buildError(504, undefined, 'Nothing was changed.'),
      ],
      [
        'it answers with a code of its own',
        buildError(504, 'gateway.timeout', 'Nothing was changed.'),
      ],
      [
        'it answers that the request took too long',
        buildError(408, 'timeout', 'Nothing was changed.'),
      ],
      ['it refuses without a code', buildError(403, undefined, 'Nothing was changed.')],
    ])('does not say that nothing was changed when %s: it may be linked', async (_, error) => {
      jest.mocked(linkSocialIdentity).mockRejectedValueOnce(error);
      const { findByText, queryByText, getByRole } = open(`${path}?state=state-1&code=code-1`);

      await findByText('account_center.connect.result_unknown');
      expect(queryByText('Nothing was changed.')).toBeNull();
      expect(replace).not.toHaveBeenCalled();
      fireEvent.click(getByRole('button'));
      expect(replace).toHaveBeenCalledWith(returnUrl);
    });

    it.each<[number, string, string]>([
      [503, 'user.account_link_try_again', 'account_center.connect.try_again'],
      [403, 'user.account_link_expired', 'account_center.connect.expired'],
      [403, 'user.account_link_start_again', 'account_center.connect.start_again'],
      [422, 'user.account_link_refused', 'account_center.connect.refused'],
      ...unknownCodes.map((code): [number, string, string] => [
        422,
        code,
        'account_center.connect.try_again',
      ]),
    ])(
      'says it in the language of the page, with a way out: %s %s',
      async (status, code, words) => {
        jest
          .mocked(linkSocialIdentity)
          .mockRejectedValueOnce(buildError(status, code, serverWords));
        const { findByText, queryByText, getByRole } = open(`${path}?state=state-1&code=code-1`);

        await findByText(words);
        expect(queryByText(serverWords)).toBeNull();
        expect(replace).not.toHaveBeenCalled();
        fireEvent.click(getByRole('button'));
        expect(replace).toHaveBeenCalledWith(returnUrl);
      }
    );
  });
});
/* eslint-enable max-lines */
