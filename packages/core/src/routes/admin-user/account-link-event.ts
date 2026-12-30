import { ManagementApiScope } from '@logto/schemas';
import { z } from 'zod';

import koaGuard from '#src/middleware/koa-guard.js';
import koaManagementApiPermission from '#src/middleware/koa-management-api-permission.js';

import type { ManagementApiRouter, RouterInitArgs } from '../types.js';

const committed = z.literal('committed');
const over = z.literal('over');

/**
 * AtomiCloud fork: for the receiver of the notices of `ACCOUNT_LINK_ONLY`. It asks what became of an
 * attempt, and says when it has stored the answer. There without the switch as well: the receiver
 * may still have to ask after it was switched off.
 */
export default function adminUserAccountLinkEventRoutes<T extends ManagementApiRouter>(
  ...[router, { queries }]: RouterInitArgs<T>
) {
  const { accountLinkAttempts } = queries;

  router.get(
    '/users/:userId/account-link-events/:eventId',
    koaManagementApiPermission(ManagementApiScope.ReadUsers),
    koaGuard({
      params: z.object({ userId: z.string().min(1), eventId: z.string().min(1) }),
      response: z.union([
        z.object({ state: committed, committedAt: z.string() }),
        z.object({ state: z.union([z.literal('open'), over, z.literal('unknown')]) }),
      ]),
      status: [200, 404, 503],
    }),
    async (ctx, next) => {
      const { userId, eventId } = ctx.guard.params;
      const result = await accountLinkAttempts.getState(userId, eventId);

      ctx.body =
        result.state === 'committed'
          ? { state: result.state, committedAt: new Date(result.committedAt).toISOString() }
          : result;
      await accountLinkAttempts.cleanUp();

      return next();
    }
  );

  router.post(
    '/users/:userId/account-link-events/:eventId/acknowledgement',
    koaManagementApiPermission(ManagementApiScope.UpdateUsers),
    koaGuard({
      params: z.object({ userId: z.string().min(1), eventId: z.string().min(1) }),
      body: z.object({ state: z.union([committed, over]) }),
      status: [204, 404, 409, 503],
    }),
    async (ctx, next) => {
      const { userId, eventId } = ctx.guard.params;

      await accountLinkAttempts.acknowledge(userId, eventId, ctx.guard.body.state);
      await accountLinkAttempts.cleanUp();
      ctx.status = 204;

      return next();
    }
  );
}
