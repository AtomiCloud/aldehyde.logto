import { ManagementApiScope } from '@logto/schemas';
import { z } from 'zod';

import {
  buildAccountLinkEventUnknownError,
  buildAccountLinkRoundOverError,
} from '#src/errors/RequestError/account-link.js';
import RequestError from '#src/errors/RequestError/index.js';
import type { WithAuthContext } from '#src/middleware/koa-auth/index.js';
import koaGuard from '#src/middleware/koa-guard.js';
import koaManagementApiPermission from '#src/middleware/koa-management-api-permission.js';
import { type AccountLinkConfig, isAccountLinkTenant } from '#src/utils/account-link-config.js';
import assertThat from '#src/utils/assert-that.js';

import type { ManagementApiRouter, RouterInitArgs } from './types.js';

const maximumLimit = 50;
/** The last event of the page before: its `committedAt` as it was given, and its `eventId`. */
const cursorRegEx = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z),([\w-]{1,21})$/;

const parseCursor = (after: string) => {
  const [, committedAt, eventId] = cursorRegEx.exec(after) ?? [];
  assertThat(
    committedAt && eventId && !Number.isNaN(Date.parse(committedAt)),
    new RequestError({ code: 'guard.invalid_input', type: 'query' })
  );

  return { committedAt, eventId };
};

const buildForbiddenError = () => new RequestError({ code: 'auth.forbidden', status: 403 });

/**
 * AtomiCloud fork: for the receiver of the events of `ACCOUNT_LINK_ONLY`. It reads every link that was
 * written, stores it, acknowledges it, and then opens the gate for a short time (see
 * `queries/account-link-gates.ts`). The events are there without the switch as well: some may still be
 * waiting after it was switched off. The gate is not. Nobody is called from here.
 */
export default function accountLinkManagementRoutes<T extends ManagementApiRouter>(
  ...[router, { id: tenantId, queries }, accountLink]: [
    ...RouterInitArgs<T>,
    accountLink?: AccountLinkConfig,
  ]
) {
  const { accountLinkAttempts, accountLinkGates } = queries;
  // Another tenant has no links, so it has no events and no gate
  const isServed = isAccountLinkTenant(tenantId);

  /**
   * An open gate says that the receiver has stored every link. So only the receiver itself can say it, by
   * its own token as a machine: no other machine and no user, whatever they are allowed to do. These
   * routes declare no permission, so they need `all` as well. Without the configuration nobody can.
   */
  const assertReceiver = ({ type, id }: WithAuthContext['auth']) => {
    assertThat(
      isServed && accountLink && type === 'app' && id === accountLink.receiverId,
      buildForbiddenError()
    );
  };

  router.get(
    '/account-link-events',
    koaManagementApiPermission(ManagementApiScope.ReadUsers),
    koaGuard({
      query: z.object({
        after: z.string().optional(),
        limit: z
          .string()
          .regex(/^\d{1,2}$/)
          .optional(),
      }),
      response: z.array(
        z.object({
          eventId: z.string(),
          userId: z.string(),
          way: z.string(),
          email: z.string(),
          committedAt: z.string(),
        })
      ),
      status: [200, 400, 403],
    }),
    async (ctx, next) => {
      assertThat(isServed, buildForbiddenError());
      const { after, limit = String(maximumLimit) } = ctx.guard.query;

      ctx.set('Cache-Control', 'no-store');
      ctx.body = await accountLinkAttempts.findEvents({
        ...(after !== undefined && { after: parseCursor(after) }),
        limit: Math.min(Math.max(Number(limit), 1), maximumLimit),
      });

      return next();
    }
  );

  router.post(
    '/account-link-events/:eventId/acknowledgement',
    koaManagementApiPermission(ManagementApiScope.UpdateUsers),
    koaGuard({ params: z.object({ eventId: z.string().min(1) }), status: [204, 404] }),
    async (ctx, next) => {
      assertThat(isServed, buildAccountLinkEventUnknownError());

      await accountLinkAttempts.acknowledge(ctx.guard.params.eventId);
      await accountLinkAttempts.cleanUp();
      ctx.status = 204;

      return next();
    }
  );

  router.post(
    '/account-link-gate/rounds',
    koaGuard({ response: z.object({ round: z.number() }), status: [201, 403] }),
    async (ctx, next) => {
      assertReceiver(ctx.auth);

      ctx.body = { round: await accountLinkGates.beginRound() };
      ctx.status = 201;

      return next();
    }
  );

  router.put(
    '/account-link-gate',
    koaGuard({
      body: z.union([
        z.object({ open: z.literal(true), round: z.number().int().positive() }),
        // Closing always counts, whatever the round is
        z.object({ open: z.literal(false), round: z.number().optional() }),
      ]),
      response: z.object({ openUntil: z.string().nullable() }),
      status: [200, 400, 403, 409],
    }),
    async (ctx, next) => {
      assertReceiver(ctx.auth);
      const { body } = ctx.guard;

      if (body.open) {
        const openUntil = await accountLinkGates.open(body.round);
        assertThat(openUntil, buildAccountLinkRoundOverError());
        ctx.body = { openUntil: new Date(openUntil).toISOString() };
      } else {
        await accountLinkGates.close();
        ctx.body = { openUntil: null };
      }

      return next();
    }
  );
}
