import { type ExperienceSocialConnector } from '@logto/schemas';
import { useCallback, useContext } from 'react';
import { useTranslation } from 'react-i18next';

import ReauthPromptContext from '@ac/Providers/ReauthPromptProvider/ReauthPromptContext';
import { type ErrorHandlers } from '@ac/hooks/use-error-handler';
import { getLocalizedConnectorName } from '@ac/utils/social-connector';

const codeWords = 'account_center.verification.error_invalid_code';

/** A map, so that a code like `constructor` finds nothing. */
const wordsByCode = new Map([
  ['user.account_link_refused', 'account_center.connect.refused'],
  ['user.account_link_expired', 'account_center.connect.expired'],
  ['user.account_link_start_again', 'account_center.connect.start_again'],
  ['user.account_link_other_user', 'account_center.connect.other_user'],
  // The next hand-over brings a new sign-in
  ['auth.unauthorized', 'account_center.connect.start_again'],
  ['verification_code.not_found', codeWords],
  ['verification_code.code_mismatch', codeWords],
  ['verification_code.expired', codeWords],
  ['verification_code.exceed_max_try', codeWords],
] as const satisfies ReadonlyArray<readonly [string, string]>);

type Words = typeof wordsByCode extends Map<string, infer Key> ? Key : never;

/**
 * AtomiCloud fork: the words for a refusal, in the language of the page. The server answers in the
 * language of the browser, and only in a built-in one: a language with custom phrases is unknown to it.
 * So its own words are never shown. A code without words here gets "try again": only for an answer
 * after which nothing was changed.
 */
const useErrorWords = (connector?: ExperienceSocialConnector) => {
  const {
    t,
    i18n: { language },
  } = useTranslation();
  const { requestReauthPrompt } = useContext(ReauthPromptContext);
  const connectorName = connector ? getLocalizedConnectorName(connector, language) : '';

  const getErrorWords = useCallback(
    (code: string): string =>
      t(new Map<string, Words>(wordsByCode).get(code) ?? 'account_center.connect.try_again', {
        connector: connectorName,
      }),
    [connectorName, t]
  );

  /** For `useErrorHandler`: every code gets the words of the page, and a dead token a new sign-in. */
  const getErrorHandlers = useCallback(
    (show: (words: string) => void): ErrorHandlers => ({
      'auth.unauthorized': () => {
        requestReauthPrompt();
      },
      global: ({ code }) => {
        show(getErrorWords(code));
      },
    }),
    [getErrorWords, requestReauthPrompt]
  );

  return { getErrorWords, getErrorHandlers };
};

export default useErrorWords;
