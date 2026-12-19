import { noop } from '@silverhand/essentials';
import { act, fireEvent, render } from '@testing-library/react';

import WebAuthnContext from '@/Providers/WebAuthnContextProvider/WebAuthnContext';

import PasskeySignInButton from '.';

const mockVerifyPasskey = jest.fn();

jest.mock('@/hooks/use-passkey-sign-in', () => ({
  __esModule: true,
  default: () => ({ handleVerifyPasskey: mockVerifyPasskey }),
}));

jest.mock('@/hooks/use-submit-interaction-error-handler', () => ({
  __esModule: true,
  default: () => jest.fn(),
}));

it('announces the pending passkey request before the debounced loader appears', async () => {
  const complete = jest.fn();
  const pending = new Promise<void>((resolve) => {
    complete.mockImplementation(resolve);
  });
  mockVerifyPasskey.mockReturnValueOnce(pending);

  const { getByRole } = render(
    <WebAuthnContext.Provider
      value={{
        authenticationOptions: { challenge: 'challenge' },
        isLoading: false,
        isPasskeyFlowProcessing: false,
        markAuthenticationOptionsConsumed: noop,
        setIsPasskeyFlowProcessing: noop,
        abortConditionalUI: noop,
        setConditionalUIAbortController: noop,
      }}
    >
      <PasskeySignInButton />
    </WebAuthnContext.Provider>
  );
  const button = getByRole('button');
  expect(button.hasAttribute('aria-busy')).toBe(false);
  fireEvent.click(button);
  expect(button.getAttribute('aria-busy')).toBe('true');
  await act(async () => {
    complete();
    await pending;
  });
  expect(button.hasAttribute('aria-busy')).toBe(false);
});
