import { useLogto } from '@logto/react';
import { HTTPError, TimeoutError } from 'ky';
import { useContext } from 'react';
import { Route, Routes } from 'react-router-dom';

import Callback from '@ac/Callback';
import PageContext from '@ac/Providers/PageContextProvider/PageContext';
import ErrorPage from '@ac/components/ErrorPage';
import GlobalLoading from '@ac/components/GlobalLoading';
import { socialCallbackRoutePrefix, socialRoutePrefix } from '@ac/constants/routes';
import Home from '@ac/pages/Home';
import { useAuthRedirect } from '@ac/use-auth-redirect';
import { accountCenterBasePath } from '@ac/utils/account-center-route';

import AccountLink from '.';
import AccountLinkCallback from './AccountLinkCallback';

type Props = {
  readonly target: string;
  readonly returnUrl: string;
};

/** The user could not be read, and a new sign-in would not help: that is only for a bad token. */
const isReadFailure = (error?: Error) =>
  (error instanceof HTTPError && error.response.status !== 401) ||
  error instanceof TimeoutError ||
  error instanceof TypeError;

/**
 * AtomiCloud fork: the whole account center with `ACCOUNT_LINK_ONLY`, in place of `Main` of upstream.
 * Only the page of the one act asks for a sign-in. Everything else is "nothing here", to everybody.
 */
const AccountLinkMain = ({ target, returnUrl }: Props) => {
  const { pathname, search } = window.location;
  const parameters = new URLSearchParams(search);
  const isAccountRoot = [accountCenterBasePath, `${accountCenterBasePath}/`].includes(pathname);
  const isAuthCallback = isAccountRoot && parameters.has('code');
  const isSilentAuthFailed = isAccountRoot && parameters.get('error') === 'login_required';
  const isInAct = pathname.startsWith(`${accountCenterBasePath}${socialRoutePrefix}/`);

  const { isAuthenticated, isLoading } = useLogto();
  const { accountCenterSettings, isLoadingExperience, isLoadingUserInfo, userInfoError } =
    useContext(PageContext);
  // The server has nothing for this user
  const isRefused = userInfoError instanceof HTTPError && userInfoError.response.status === 403;
  const hasFailed = isReadFailure(userInfoError);
  const needsUser = isInAct && !hasFailed;

  useAuthRedirect({ isInCallback: !needsUser && !isSilentAuthFailed, isSilentAuthFailed });

  if (pathname.startsWith(`${accountCenterBasePath}${socialCallbackRoutePrefix}/`)) {
    return (
      <Routes>
        <Route
          path={`${socialCallbackRoutePrefix}/:connectorId`}
          element={<AccountLinkCallback returnUrl={returnUrl} />}
        />
      </Routes>
    );
  }

  if (isAuthCallback) {
    return <Callback />;
  }

  if (
    isLoadingExperience ||
    (needsUser && ((!isAuthenticated && isLoading) || isLoadingUserInfo)) ||
    (isSilentAuthFailed && accountCenterSettings?.enabled)
  ) {
    return <GlobalLoading />;
  }

  if (isInAct && hasFailed && !isRefused && accountCenterSettings?.enabled) {
    return (
      <ErrorPage
        titleKey="error.something_went_wrong"
        messageKey="error.unknown"
        action={{
          titleKey: 'action.back',
          onClick: () => {
            window.location.replace(returnUrl);
          },
        }}
      />
    );
  }

  if (!needsUser || !accountCenterSettings?.enabled) {
    return <Home />;
  }

  return (
    <Routes>
      <Route
        path={`${socialRoutePrefix}/:connectorId`}
        element={<AccountLink target={target} returnUrl={returnUrl} />}
      />
      <Route path="*" element={<Home />} />
    </Routes>
  );
};

export default AccountLinkMain;
