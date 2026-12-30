import { useLogto } from '@logto/react';
import { HTTPError } from 'ky';
import { useContext } from 'react';
import { Route, Routes } from 'react-router-dom';

import Callback from '@ac/Callback';
import PageContext from '@ac/Providers/PageContextProvider/PageContext';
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
  // The server has nothing for this user. Signing in once more would not change that.
  const isRefused = userInfoError instanceof HTTPError && userInfoError.response.status === 403;
  const needsUser = isInAct && !isRefused;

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
