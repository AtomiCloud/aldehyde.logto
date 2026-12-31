import { ManagementApiScope } from '@logto/schemas';
import { z } from 'zod';

import {
  buildAccountLinkEventUnknownError,
  buildAccountLinkRoundOverError,
} from '#src/errors/RequestError/account-link.js';
import RequestError from '#src/errors/RequestError/index.js';
import koaGuard from '#src/middleware/koa-guard.js';
import koaManagementApiPermission from '#src/middleware/koa-management-api-permission.js';
import { isAccountLinkTenant } from '#src/utils/account-link-config.js';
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
 * `queries/account-link-gates.ts`). There without the switch as well: events may still be waiting after
 * it was switched off. Nobody is called from here.
 */
export default function accountLinkManagementRoutes<T extends ManagementApiRouter>(
  ...[router, { id: tenantId, queries }]: RouterInitArgs<T>
) {
  const { accountLinkAttempts, accountLinkGates } = queries;
  // Another tenant has no links, so it has no events and no gate
  const isServed = isAccountLinkTenant(tenantId);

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
    koaManagementApiPermission(ManagementApiScope.UpdateUsers),
    koaGuard({ response: z.object({ round: z.number() }), status: [201, 403] }),
    async (ctx, next) => {
      assertThat(isServed, buildForbiddenError());

      ctx.body = { round: await accountLinkGates.beginRound() };
      ctx.status = 201;

      return next();
    }
  );

  router.put(
    '/account-link-gate',
    koaManagementApiPermission(ManagementApiScope.UpdateUsers),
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
      assertThat(isServed, buildForbiddenError());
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
