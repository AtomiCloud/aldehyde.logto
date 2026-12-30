import { UniqueIntegrityConstraintViolationError } from '@silverhand/slonik';

import koaSlonikErrorHandler from '#src/middleware/koa-slonik-error-handler.js';
import { createContextWithRouteParameters } from '#src/utils/test-utils.js';

import { buildAccountLinkRefusedError } from './account-link.js';

const { jest } = import.meta;

describe('a social account that opens another user', () => {
  it('is refused with the same words by every API, never with a 500', async () => {
    const next = jest
      .fn()
      .mockRejectedValue(
        new UniqueIntegrityConstraintViolationError(
          new Error(' '),
          'users__identities_google_user_id'
        )
      );

    await expect(
      koaSlonikErrorHandler()(createContextWithRouteParameters(), next)
    ).rejects.toMatchError(buildAccountLinkRefusedError('google'));
    expect(buildAccountLinkRefusedError('google')).toMatchObject({
      code: 'user.account_link_refused',
      status: 422,
    });
  });
});
