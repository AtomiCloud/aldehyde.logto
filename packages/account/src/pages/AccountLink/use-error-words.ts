import { type ExperienceSocialConnector, type RequestErrorBody } from '@logto/schemas';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { getLocalizedConnectorName } from '@ac/utils/social-connector';

const wordsByCode = Object.freeze({
  'user.account_link_refused': 'account_center.connect.refused',
  'user.account_link_expired': 'account_center.connect.expired',
  'user.account_link_try_again': 'account_center.connect.try_again',
  'verification_code.not_found': 'account_center.verification.error_invalid_code',
  'verification_code.code_mismatch': 'account_center.verification.error_invalid_code',
  'verification_code.expired': 'account_center.verification.error_invalid_code',
  'verification_code.exceed_max_try': 'account_center.verification.error_invalid_code',
} as const);

const isKnownCode = (code: string): code is keyof typeof wordsByCode => code in wordsByCode;

/**
 * AtomiCloud fork: the words for an error, in the language of the page. The server answers in the
 * language of the browser, and only in a built-in one: a language with custom phrases is unknown to it.
 * Its words are left for every other code.
 */
const useErrorWords = (connector?: ExperienceSocialConnector) => {
  const {
    t,
    i18n: { language },
  } = useTranslation();
  const connectorName = connector ? getLocalizedConnectorName(connector, language) : '';

  return useCallback(
    ({ code, message }: Pick<RequestErrorBody, 'code' | 'message'>): string =>
      isKnownCode(code) ? t(wordsByCode[code], { connector: connectorName }) : message,
    [connectorName, t]
  );
};

export default useErrorWords;
