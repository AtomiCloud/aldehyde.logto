import { type RequestErrorBody } from '@logto/schemas';
import { trySafe } from '@silverhand/essentials';
import { HTTPError } from 'ky';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams, useSearchParams } from 'react-router-dom';

import PageContext from '@ac/Providers/PageContextProvider/PageContext';
import { linkSocialIdentity, verifySocialVerification } from '@ac/apis/social';
import ErrorPage from '@ac/components/ErrorPage';
import GlobalLoading from '@ac/components/GlobalLoading';
import useApi from '@ac/hooks/use-api';
import useErrorHandler from '@ac/hooks/use-error-handler';
import { accountStorage } from '@ac/utils/session-storage';

import useErrorWords from './use-error-words';

type Props = {
  readonly returnUrl: string;
};

/**
 * The code of the server for a link that it did not write. Undefined when nobody can tell: the
 * answer is lost, too late, or not a decision of the server. Then the link may be there.
 */
const readRefusal = async (error: unknown) => {
  if (!(error instanceof HTTPError)) {
    return;
  }

  const body = await trySafe(error.response.json<RequestErrorBody>());
  // Not only the service answers: something in between can as well, also with a body
  if (typeof body?.code !== 'string') {
    return;
  }

  const { status } = error.response;
  const isDecision = status < 500 && status !== 408;

  return isDecision || body.code === 'user.account_link_try_again' ? body.code : undefined;
};

/** AtomiCloud fork: the way back from the provider, see `./index.tsx`. */
const AccountLinkCallback = ({ returnUrl }: Props) => {
  const { t } = useTranslation();
  const { connectorId = '' } = useParams<{ connectorId: string }>();
  const [searchParameters] = useSearchParams();
  const { experienceSettings, isLoadingExperience } = useContext(PageContext);
  const [errorMessage, setErrorMessage] = useState<string>();
  const hasStarted = useRef(false);
  const verifySocial = useApi(verifySocialVerification, { silent: true });
  const linkSocial = useApi(linkSocialIdentity, { silent: true });
  const handleError = useErrorHandler();
  const { getErrorWords, getErrorHandlers } = useErrorWords(
    experienceSettings?.socialConnectors.find(({ id }) => id === connectorId)
  );

  const leave = useCallback(() => {
    window.location.replace(returnUrl);
  }, [returnUrl]);

  useEffect(() => {
    // The settings bring the language of the words below
    if (isLoadingExperience || hasStarted.current) {
      return;
    }

    // eslint-disable-next-line @silverhand/fp/no-mutation
    hasStarted.current = true;

    const flow = accountStorage.socialFlow.get(connectorId);
    accountStorage.socialFlow.clear(connectorId);

    // Cancelled at the provider: nothing changed and nothing is wrong
    if (searchParameters.has('error')) {
      leave();
      return;
    }

    if (flow?.status !== 'pending' || flow.state !== searchParameters.get('state')) {
      setErrorMessage(t('error.invalid_connector_auth'));
      return;
    }

    const showError = async (error: unknown) => {
      setErrorMessage(t('error.unknown'));
      await handleError(error, getErrorHandlers(setErrorMessage));
    };

    const finish = async () => {
      const [verifyError] = await verifySocial({
        verificationRecordId: flow.verificationRecordId,
        connectorData: {
          code: searchParameters.get('code') ?? '',
          state: flow.state,
          redirectUri: `${window.location.origin}/callback/${connectorId}`,
        },
      });

      if (verifyError) {
        await showError(verifyError);
        return;
      }

      const [linkError] = await linkSocial(flow.verificationRecordId);

      if (linkError) {
        const refusal = await readRefusal(linkError);
        setErrorMessage(
          refusal ? getErrorWords(refusal) : t('account_center.connect.result_unknown')
        );
        return;
      }

      leave();
    };

    void finish();
  }, [
    connectorId,
    getErrorHandlers,
    getErrorWords,
    handleError,
    isLoadingExperience,
    leave,
    linkSocial,
    searchParameters,
    t,
    verifySocial,
  ]);

  return errorMessage ? (
    <ErrorPage
      titleKey="error.something_went_wrong"
      rawMessage={errorMessage}
      action={{ titleKey: 'action.back', onClick: leave }}
    />
  ) : (
    <GlobalLoading />
  );
};

export default AccountLinkCallback;
