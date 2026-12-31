import ky from 'ky';

import { getAccountLink } from '@ac/utils/account-link';
import { accountLinkGrant } from '@ac/utils/account-link-launch';

export const createAuthenticatedKy = (accessToken: string) =>
  ky.create({
    hooks: {
      beforeRequest: [
        (request) => {
          request.headers.set('Authorization', `Bearer ${accessToken}`);

          // AtomiCloud fork: with `ACCOUNT_LINK_ONLY` nothing is answered without it
          const grant = getAccountLink() && accountLinkGrant.get();

          if (grant) {
            request.headers.set('account-link-grant', grant);
          }
        },
      ],
    },
  });
