import { useLogto } from '@logto/react';
import { type RequestErrorBody, type UserProfileResponse } from '@logto/schemas';
import { trySafe } from '@silverhand/essentials';
import { HTTPError } from 'ky';
import { useEffect, useRef, useState } from 'react';

import { redeemAccountLinkLaunch } from '@ac/apis/account-link';
import { getUserInfo } from '@ac/apis/user';
import useApi from '@ac/hooks/use-api';
import { accountLinkGrant, accountLinkLaunch } from '@ac/utils/account-link-launch';

type HandedOverUser = {
  userInfo?: Partial<UserProfileResponse>;
  /** The code of the server, or an empty one when there is none. Nothing was changed in any case. */
  errorCode?: string;
};

const readCode = async (error: unknown) => {
  const body =
    error instanceof HTTPError && (await trySafe(error.response.json<RequestErrorBody>()));

  return body && typeof body.code === 'string' ? body.code : '';
};

/**
 * AtomiCloud fork: hand the value of the application in, once, and only then read who the user is.
 * Without a value the grant of this tab counts, if there is one.
 */
const useHandedOverUser = (isReady: boolean): HandedOverUser => {
  const { isAuthenticated } = useLogto();
  const [user, setUser] = useState<HandedOverUser>({});
  const hasStarted = useRef(false);
  const redeem = useApi(redeemAccountLinkLaunch, { silent: true });
  const readUser = useApi(getUserInfo, { silent: true });

  useEffect(() => {
    if (!isReady || !isAuthenticated || hasStarted.current) {
      return;
    }

    // eslint-disable-next-line @silverhand/fp/no-mutation
    hasStarted.current = true;

    const load = async () => {
      const launch = accountLinkLaunch.use();

      if (launch) {
        const [error, redeemed] = await redeem(launch);

        if (!redeemed) {
          setUser({ errorCode: await readCode(error) });
          return;
        }

        accountLinkGrant.set(redeemed.grant);
      }

      const [error, userInfo] = await readUser();
      setUser(userInfo ? { userInfo } : { errorCode: await readCode(error) });
    };

    void load();
  }, [isAuthenticated, isReady, readUser, redeem]);

  return user;
};

export default useHandedOverUser;
