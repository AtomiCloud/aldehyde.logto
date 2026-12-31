import { ConnectorType } from '@logto/connector-kit';
import { ForgotPasswordMethod, SignInIdentifier, SignInMode } from '@logto/schemas';

import { updateSignInExperience } from '#src/api/sign-in-experience.js';
import { clearSsoConnectors } from '#src/api/sso-connector.js';
import { demoAppUrl } from '#src/constants.js';
import {
  clearConnectorsByTypes,
  setEmailConnector,
  setSmsConnector,
} from '#src/helpers/connector.js';
import ExpectExperience from '#src/ui-helpers/expect-experience.js';

/** What each first screen draws and no other one, the sign-in page that they fall back to least of all. */
const ownWords = Object.freeze({
  'sign-in': ['div[class$=headline]', 'Sign in to your account'],
  register: ['div[class$=headline]', 'Create your account'],
  'single-sign-on': ['div[class$=description]', 'Enter your enterprise email address'],
  'identifier-sign-in': ['div[class$=description]', 'to sign in.'],
  'identifier-register': ['div[class$=description]', 'to create a new account.'],
  'reset-password': ['div[class$=title]', 'Reset password'],
} as const);

/**
 * The server sends the browser to the wanted address, and the page decides only then whether it stays
 * there or falls back to the sign-in page. So the address alone proves nothing: what the page draws does,
 * and the address after that.
 */
const expectToLandOn = async (experience: ExpectExperience, path: keyof typeof ownWords) => {
  const [selector, text] = ownWords[path];
  await experience.waitToBeAt(path);
  await experience.toMatchElement(selector, { text });
  experience.toBeAt(path);
};

describe('first screen', () => {
  beforeAll(async () => {
    await clearConnectorsByTypes([ConnectorType.Social, ConnectorType.Email, ConnectorType.Sms]);
    await clearSsoConnectors();
    await setEmailConnector();
    await setSmsConnector();
    await updateSignInExperience({
      signInMode: SignInMode.SignInAndRegister,
      forgotPasswordMethods: [
        ForgotPasswordMethod.EmailVerificationCode,
        ForgotPasswordMethod.PhoneVerificationCode,
      ],
    });
  });

  describe('sign-in page', () => {
    it('should be landed on sign-in page directly', async () => {
      const experience = new ExpectExperience(await browser.newPage());
      const url = new URL(demoAppUrl);
      url.searchParams.set('first_screen', 'sign_in');
      await experience.page.goto(url.href);
      await expectToLandOn(experience, 'sign-in');
      await experience.page.close();
    });
  });

  describe('register page', () => {
    it('should be landed on register page directly', async () => {
      const experience = new ExpectExperience(await browser.newPage());
      const url = new URL(demoAppUrl);
      url.searchParams.set('first_screen', 'register');
      await experience.page.goto(url.href);
      await expectToLandOn(experience, 'register');
      await experience.page.close();
    });
  });

  describe('single sign-on page', () => {
    it('should be landed on single sign-on page directly', async () => {
      await updateSignInExperience({
        singleSignOnEnabled: true,
      });
      const experience = new ExpectExperience(await browser.newPage());
      const url = new URL(demoAppUrl);
      url.searchParams.set('first_screen', 'single_sign_on');
      await experience.page.goto(url.href);
      await expectToLandOn(experience, 'single-sign-on');
      await experience.page.close();
    });

    it('should fallback to sign-in page if SSO is not enabled', async () => {
      // Turn off SSO
      await updateSignInExperience({
        singleSignOnEnabled: false,
      });
      const experience = new ExpectExperience(await browser.newPage());
      const url = new URL(demoAppUrl);
      url.searchParams.set('first_screen', 'single_sign_on');
      await experience.page.goto(url.href);
      await experience.waitToBeAt('sign-in');
      await experience.page.close();
    });
  });

  describe('identifier sign-in page', () => {
    // eslint-disable-next-line @silverhand/fp/no-let
    let experience: ExpectExperience;
    // eslint-disable-next-line @silverhand/fp/no-let
    let url: URL;

    beforeEach(async () => {
      // Enable all sign-in methods
      await updateSignInExperience({
        signIn: {
          methods: [
            {
              identifier: SignInIdentifier.Username,
              password: true,
              verificationCode: false,
              isPasswordPrimary: true,
            },
            {
              identifier: SignInIdentifier.Email,
              password: true,
              verificationCode: true,
              isPasswordPrimary: true,
            },
            {
              identifier: SignInIdentifier.Phone,
              password: true,
              verificationCode: true,
              isPasswordPrimary: true,
            },
          ],
        },
        signInMode: SignInMode.SignIn,
      });

      // eslint-disable-next-line @silverhand/fp/no-mutation
      experience = new ExpectExperience(await browser.newPage());
      // eslint-disable-next-line @silverhand/fp/no-mutation
      url = new URL(demoAppUrl);
      url.searchParams.set('first_screen', 'identifier:sign_in');
    });

    afterEach(async () => {
      await experience.page.close();
    });

    it('should render all identifiers', async () => {
      await experience.page.goto(url.href);
      await expectToLandOn(experience, 'identifier-sign-in');
      await experience.toMatchElement('label', { text: 'Username / Email / Phone number' });
    });

    it('should render filtered identifiers (Username and Email)', async () => {
      url.searchParams.set(
        'identifier',
        [SignInIdentifier.Username, SignInIdentifier.Email].join(' ')
      );
      await experience.page.goto(url.href);
      await expectToLandOn(experience, 'identifier-sign-in');
      await experience.toMatchElement('label', { text: 'Username / Email' });
    });

    it('should render only Email identifier', async () => {
      url.searchParams.set('identifier', SignInIdentifier.Email);
      await experience.page.goto(url.href);
      await expectToLandOn(experience, 'identifier-sign-in');
      await experience.toMatchElement('label', { text: 'Email' });
    });

    it('should render filtered identifiers (Email and Phone)', async () => {
      url.searchParams.set(
        'identifier',
        [SignInIdentifier.Email, SignInIdentifier.Phone].join(' ')
      );
      await experience.page.goto(url.href);
      await expectToLandOn(experience, 'identifier-sign-in');
      await experience.toMatchElement('label', { text: 'Email / Phone number' });
    });

    it('should fallback to sign-in page if not sign-in methods are enabled', async () => {
      await updateSignInExperience({
        signUp: {
          identifiers: [],
          password: false,
          verify: false,
        },
        signIn: {
          methods: [],
        },
      });
      await experience.page.goto(url.href);
      await experience.waitToBeAt('sign-in');
    });
  });

  describe('identifier register page', () => {
    // eslint-disable-next-line @silverhand/fp/no-let
    let experience: ExpectExperience;
    // eslint-disable-next-line @silverhand/fp/no-let
    let url: URL;

    beforeEach(async () => {
      await updateSignInExperience({
        signUp: {
          identifiers: [SignInIdentifier.Email, SignInIdentifier.Phone],
          password: false,
          verify: true,
        },
        signInMode: SignInMode.SignInAndRegister,
      });

      // eslint-disable-next-line @silverhand/fp/no-mutation
      experience = new ExpectExperience(await browser.newPage());
      // eslint-disable-next-line @silverhand/fp/no-mutation
      url = new URL(demoAppUrl);
      url.searchParams.set('first_screen', 'identifier:register');
    });

    afterEach(async () => {
      await experience.page.close();
    });

    it('should render all identifiers', async () => {
      await experience.page.goto(url.href);
      await expectToLandOn(experience, 'identifier-register');
      await experience.toMatchElement('label', { text: 'Email / Phone number' });
    });

    it('should render filtered identifier Email', async () => {
      url.searchParams.set('identifier', SignInIdentifier.Email);
      await experience.page.goto(url.href);
      await expectToLandOn(experience, 'identifier-register');
      await experience.toMatchElement('label', { text: 'Email' });
    });

    it('should fallback to sign-in page if not sign-up methods are enabled', async () => {
      await updateSignInExperience({
        signUp: {
          identifiers: [],
          password: false,
          verify: false,
        },
      });

      await experience.page.goto(url.href);
      await experience.waitToBeAt('sign-in');
    });

    it('should fallback to sign-in page if sign-in mode is `SignIn` only', async () => {
      await updateSignInExperience({
        signUp: { identifiers: [SignInIdentifier.Email], password: false, verify: true },
        signInMode: SignInMode.SignIn,
      });

      await experience.page.goto(url.href);
      await experience.waitToBeAt('sign-in');
    });
  });

  describe('reset password page', () => {
    // eslint-disable-next-line @silverhand/fp/no-let
    let experience: ExpectExperience;
    // eslint-disable-next-line @silverhand/fp/no-let
    let url: URL;

    beforeEach(async () => {
      await updateSignInExperience({
        forgotPasswordMethods: [
          ForgotPasswordMethod.EmailVerificationCode,
          ForgotPasswordMethod.PhoneVerificationCode,
        ],
      });

      // eslint-disable-next-line @silverhand/fp/no-mutation
      experience = new ExpectExperience(await browser.newPage());
      // eslint-disable-next-line @silverhand/fp/no-mutation
      url = new URL(demoAppUrl);
      url.searchParams.set('first_screen', 'reset_password');
    });

    afterEach(async () => {
      await experience.page.close();
    });

    it('should be landed on reset password page directly and render all identifiers', async () => {
      await experience.page.goto(url.href);
      await expectToLandOn(experience, 'reset-password');
      await experience.toMatchElement('label', { text: 'Email / Phone number' });
    });

    it('should fallback to sign-in page if forgot password is disabled', async () => {
      await updateSignInExperience({
        forgotPasswordMethods: [],
      });
      await clearConnectorsByTypes([ConnectorType.Email, ConnectorType.Sms]);

      await experience.page.goto(url.href);
      await experience.waitToBeAt('sign-in');

      // Reset SMS & Email connectors
      await setEmailConnector();
      await setSmsConnector();
    });

    it.each([
      {
        value: SignInIdentifier.Phone,
        label: 'Phone number',
      },
      {
        value: SignInIdentifier.Email,
        label: 'Email',
      },
    ])('should render filtered identifiers', async ({ value, label }) => {
      url.searchParams.delete('identifier');
      url.searchParams.set('identifier', value);
      await experience.page.goto(url.href);
      await expectToLandOn(experience, 'reset-password');
      await experience.toMatchElement('label', { text: label });
    });
  });
});
