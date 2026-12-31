import { useLogto } from '@logto/react';
import { useContext, useState } from 'react';
import { Route, Routes } from 'react-router-dom';

import Callback from '@ac/Callback';
import PageContext from '@ac/Providers/PageContextProvider/PageContext';
import ErrorPage from '@ac/components/ErrorPage';
import GlobalLoading from '@ac/components/GlobalLoading';
import { socialCallbackRoutePrefix, socialRoutePrefix } from '@ac/constants/routes';
import Home from '@ac/pages/Home';
import { useAuthRedirect } from '@ac/use-auth-redirect';
import { accountCenterBasePath } from '@ac/utils/account-center-route';
import { accountLinkGrant, accountLinkLaunch } from '@ac/utils/account-link-launch';

import AccountLink from '.';
import AccountLinkCallback from './AccountLinkCallback';
import useErrorWords from './use-error-words';
import useHandedOverUser from './use-handed-over-user';

type Props = {
  readonly target: string;
  readonly returnUrl: string;
};

const startAgain = 'user.account_link_start_again';
const otherUser = 'user.account_link_other_user';

/**
 * AtomiCloud fork: the whole account center with `ACCOUNT_LINK_ONLY`, in place of `Main` of upstream.
 * Only the page of the one act asks for a sign-in, and only when the application has handed a user
 * over. Everything else is "nothing here", to everybody.
 */
const AccountLinkMain = ({ target, returnUrl }: Props) => {
  const { pathname, search } = window.location;
  const parameters = new URLSearchParams(search);
  const isAccountRoot = [accountCenterBasePath, `${accountCenterBasePath}/`].includes(pathname);
  const isAuthCallback = isAccountRoot && parameters.has('code');
  const isSilentAuthFailed = isAccountRoot && parameters.get('error') === 'login_required';
  const isInAct = pathname.startsWith(`${accountCenterBasePath}${socialRoutePrefix}/`);

  const { signOut } = useLogto();
  const { accountCenterSettings, isLoadingExperience } = useContext(PageContext);
  const isEnabled = Boolean(accountCenterSettings?.enabled);
  const { getErrorWords } = useErrorWords();
  // Without a value or a grant not even a token is asked for: its answer could tell of another user.
  // Read once, because the value is used up while the user is read.
  // eslint-disable-next-line react/hook-use-state -- it never changes
  const [isHandedOver] = useState(
    () => accountLinkLaunch.has() || accountLinkGrant.get() !== undefined
  );
  const { userInfo, errorCode } = useHandedOverUser(
    isInAct && isHandedOver && !isLoadingExperience && isEnabled
  );

  useAuthRedirect({
    isInCallback: !(isInAct && isHandedOver) && !isSilentAuthFailed,
    isSilentAuthFailed,
  });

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

  if (isLoadingExperience || (isSilentAuthFailed && isEnabled)) {
    return <GlobalLoading />;
  }

  // The server has nothing for this user, whoever handed it over
  if (!isInAct || !isEnabled || errorCode === 'auth.forbidden') {
    return <Home />;
  }

  const refusal = isHandedOver ? errorCode : startAgain;

  if (refusal !== undefined) {
    return (
      <ErrorPage
        titleKey="error.something_went_wrong"
        rawMessage={getErrorWords(refusal)}
        action={
          refusal === otherUser
            ? {
                titleKey: 'account_center.page.sign_out',
                onClick: () => {
                  void signOut(returnUrl);
                },
              }
            : {
                titleKey: 'action.back',
                onClick: () => {
                  window.location.replace(returnUrl);
                },
              }
        }
      />
    );
  }

  if (!userInfo) {
    return <GlobalLoading />;
  }

  return (
    <Routes>
      <Route
        path={`${socialRoutePrefix}/:connectorId`}
        element={<AccountLink target={target} returnUrl={returnUrl} userInfo={userInfo} />}
      />
      <Route path="*" element={<Home />} />
    </Routes>
  );
};

export default AccountLinkMain;
