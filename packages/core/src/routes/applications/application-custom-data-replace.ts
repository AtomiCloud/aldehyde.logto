/**
 * AtomiCloud fork patch: `PUT /api/applications/:id/custom-data` replaces the whole custom data, but
 * only if it is still what the caller last read (`expected`). Otherwise it answers 409 and changes
 * nothing. The Admin Console's settings form uses it when a person edits the custom data box, so two
 * sessions never overwrite each other's keys, however closely their requests overlap.
 */
import { jsonObjectGuard } from '@logto/schemas';
import { z } from 'zod';

import RequestError from '#src/errors/RequestError/index.js';
import koaGuard from '#src/middleware/koa-guard.js';
import { createApplicationCustomDataQueries } from '#src/queries/application-custom-data.js';

import { type ManagementApiRouter, type RouterInitArgs } from '../types.js';

export default function applicationCustomDataReplaceRoutes<T extends ManagementApiRouter>(
  ...[router, { queries }]: RouterInitArgs<T>
) {
  const { replaceCustomDataIfUnchanged } = createApplicationCustomDataQueries(queries.pool);

  router.put(
    '/applications/:applicationId/custom-data',
    koaGuard({
      params: z.object({ applicationId: z.string() }),
      body: z.object({ expected: jsonObjectGuard, customData: jsonObjectGuard }),
      response: jsonObjectGuard,
      status: [200, 404, 409],
    }),
    async (ctx, next) => {
      const {
        params: { applicationId },
        body: { expected, customData },
      } = ctx.guard;
      const result = await replaceCustomDataIfUnchanged(applicationId, expected, customData);

      if (result.status === 'missing') {
        throw new RequestError({
          code: 'entity.not_exists_with_id',
          status: 404,
          name: 'application',
          id: applicationId,
        });
      }

      if (result.status === 'changed') {
        throw new RequestError({ code: 'entity.db_constraint_violated', status: 409 });
      }

      ctx.body = result.customData;

      return next();
    }
  );
}
