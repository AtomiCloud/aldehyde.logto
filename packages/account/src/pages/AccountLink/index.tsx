/**
 * AtomiCloud fork: connect one social provider, and nothing else (`ACCOUNT_LINK_ONLY`): a code to the
 * email of the user, then the provider, then back to the one address the server gave us. An address
 * in the URL is never used. The server holds every rule of this again.
 */
import Button from '@experience/shared/components/Button';
import { accountCenterSocialStatePrefix, type ExperienceSocialConnector } from '@logto/schemas';
import { useCallback, useContext, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router-dom';

import LoadingContext from '@ac/Providers/LoadingContextProvider/LoadingContext';
import PageContext from '@ac/Providers/PageContextProvider/PageContext';
import { createSocialVerification } from '@ac/apis/social';
import { sendEmailVerificationCode, verifyEmailVerificationCode } from '@ac/apis/verification';
import ErrorPage from '@ac/components/ErrorPage';
import GlobalLoading from '@ac/components/GlobalLoading';
import useApi from '@ac/hooks/use-api';
import useErrorHandler from '@ac/hooks/use-error-handler';
import SecondaryPageLayout from '@ac/layouts/SecondaryPageLayout';
import IdentifierVerifyStep from '@ac/pages/CodeFlow/IdentifierVerifyStep';
import Home from '@ac/pages/Home';
import { accountStorage } from '@ac/utils/session-storage';
import { getLocalizedConnectorName } from '@ac/utils/social-connector';

import useErrorWords from './use-error-words';

type Props = {
  readonly target: string;
  readonly returnUrl: string;
};

type FlowProps = {
  readonly connector: ExperienceSocialConnector;
  readonly email: string;
  readonly returnUrl: string;
};

const Flow = ({ connector, email, returnUrl }: FlowProps) => {
  const {
    i18n: { language },
  } = useTranslation();
  const { loading } = useContext(LoadingContext);
  const { setToast } = useContext(PageContext);
  const [verificationRecordId, setVerificationRecordId] = useState<string>();
  const [codeError, setCodeError] = useState<string>();
  const [resetSignal, setResetSignal] = useState(0);
  const sendCode = useApi(sendEmailVerificationCode);
  const verifyCode = useApi(verifyEmailVerificationCode);
  const createSocial = useApi(createSocialVerification);
  const handleError = useErrorHandler();
  const { getErrorWords, getErrorHandlers } = useErrorWords(connector);
  const toastHandlers = getErrorHandlers(setToast);

  const goToProvider = async () => {
    const state = `${accountCenterSocialStatePrefix}${crypto.randomUUID().replaceAll('-', '')}`;
    const [error, result] = await createSocial({
      connectorId: connector.id,
      state,
      redirectUri: `${window.location.origin}/callback/${connector.id}`,
    });

    if (!result) {
      // The code is used up, so the way starts again
      setVerificationRecordId(undefined);
      await handleError(error, toastHandlers);
      return;
    }

    accountStorage.socialFlow.setPending(connector.id, {
      verificationRecordId: result.verificationRecordId,
      expiresAt: result.expiresAt,
      state,
      mode: 'add',
    });
    window.location.assign(result.authorizationUri);
  };

  if (!verificationRecordId) {
    return (
      <SecondaryPageLayout
        title="account_center.connect.title"
        description="account_center.connect.description"
        descriptionProps={{ email, connector: getLocalizedConnectorName(connector, language) }}
        onBack={() => {
          window.location.replace(returnUrl);
        }}
      >
        <Button
          title="account_center.code_verification.send"
          type="primary"
          isLoading={loading}
          onClick={async () => {
            const [error, result] = await sendCode(email);

            if (!result) {
              await handleError(error, toastHandlers);
              return;
            }

            setVerificationRecordId(result.verificationRecordId);
          }}
        />
      </SecondaryPageLayout>
    );
  }

  return (
    <IdentifierVerifyStep
      identifier={email}
      verificationRecordId={verificationRecordId}
      codeInputName="accountLinkCode"
      translation={{
        titleKey: 'account_center.email.verification_title',
        descriptionKey: 'account_center.email.verification_description',
        descriptionProps: { email_address: email },
      }}
      errorMessage={codeError}
      clearErrorMessage={() => {
        setCodeError(undefined);
      }}
      resetSignal={resetSignal}
      sendCode={sendEmailVerificationCode}
      resendErrorHandlers={toastHandlers}
      onResent={setVerificationRecordId}
      onResendFailed={setCodeError}
      onInvalidCode={setCodeError}
      onBack={() => {
        setCodeError(undefined);
        setVerificationRecordId(undefined);
      }}
      onSubmit={async (code) => {
        const [error] = await verifyCode({ verificationRecordId, code, email });

        if (error) {
          await handleError(error, {
            ...getErrorHandlers((words) => {
              setCodeError(words);
              setResetSignal((current) => current + 1);
            }),
            'user.account_link_expired': ({ code }) => {
              setVerificationRecordId(undefined);
              setCodeError(undefined);
              setToast(getErrorWords(code));
            },
          });
          return;
        }

        await goToProvider();
      }}
    />
  );
};

const AccountLink = ({ target, returnUrl }: Props) => {
  const { connectorId } = useParams<{ connectorId: string }>();
  const { experienceSettings, isLoadingUserInfo, userInfo, userInfoError } =
    useContext(PageContext);
  const connector = experienceSettings?.socialConnectors.find(
    (connector) => connector.id === connectorId && connector.target === target
  );
  const isConnected = Boolean(userInfo?.identities?.[target]);
  const leave = useCallback(() => {
    window.location.replace(returnUrl);
  }, [returnUrl]);

  useEffect(() => {
    if (connector && isConnected) {
      leave();
    }
  }, [connector, isConnected, leave]);

  if (!connector) {
    return <Home />;
  }

  if (isLoadingUserInfo || Boolean(userInfoError) || !userInfo || isConnected) {
    return <GlobalLoading />;
  }

  if (!userInfo.primaryEmail) {
    return (
      <ErrorPage
        titleKey="account_center.connect.title"
        messageKey="account_center.connect.no_email"
      />
    );
  }

  return <Flow connector={connector} email={userInfo.primaryEmail} returnUrl={returnUrl} />;
};

export default AccountLink;
