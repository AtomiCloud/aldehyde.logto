import { createMockPool, createMockQueryResult } from '@silverhand/slonik';

import koaErrorHandler from '#src/middleware/koa-error-handler.js';
import koaI18next from '#src/middleware/koa-i18next.js';
import { MockTenant } from '#src/test-utils/tenant.js';
import { createRequester } from '#src/utils/test-utils.js';

const { jest } = import.meta;

const { default: applicationCustomDataReplaceRoutes } = await import(
  './application-custom-data-replace.js'
);

const stored = { 'cloud.atomi/last-applied': { hash: 'a' } };
const next = { ...stored, note: 'mine' };

/** A pool whose first query is the compare-and-replace and whose second is the existence check. */
const requestWith = (rows: { replaced?: boolean; exists?: boolean }) => {
  const query = jest.fn(async (statement: string) =>
    createMockQueryResult(
      (statement.includes('update applications')
        ? rows.replaced
          ? [{ customData: next }]
          : []
        : [{ exists: Boolean(rows.exists) }]) as never
    )
  );
  const tenant = new MockTenant();

  // eslint-disable-next-line @silverhand/fp/no-mutating-assign
  Object.assign(tenant.queries, { pool: createMockPool({ query }) });

  return {
    query,
    request: createRequester({
      authedRoutes: applicationCustomDataReplaceRoutes,
      middlewares: [koaI18next(), koaErrorHandler()],
      tenantContext: tenant,
    }),
  };
};

describe('PUT /applications/:id/custom-data (replace if unchanged)', () => {
  it('replaces the custom data when it is what the caller read', async () => {
    const { request, query } = requestWith({ replaced: true });
    const response = await request
      .put('/applications/app/custom-data')
      .send({ expected: stored, customData: next });

    expect(response.status).toEqual(200);
    expect(response.body).toEqual(next);
    // One statement does the compare and the replace: it needs no earlier read to race with.
    expect(query).toHaveBeenCalledTimes(1);
    const statement = String(query.mock.calls[0]?.[0]);

    expect(statement).toContain('update applications');
    expect(statement).toMatch(/custom_data = \$\d+/);
  });

  it('answers 409 and changes nothing when the custom data changed in the meantime', async () => {
    const { request } = requestWith({ replaced: false, exists: true });
    const response = await request
      .put('/applications/app/custom-data')
      .send({ expected: stored, customData: next });

    expect(response.status).toEqual(409);
  });

  it('answers 404 for an unknown application', async () => {
    const { request } = requestWith({ replaced: false, exists: false });
    const response = await request
      .put('/applications/nope/custom-data')
      .send({ expected: {}, customData: {} });

    expect(response.status).toEqual(404);
  });

  it('refuses a body that has no expected value', async () => {
    const { request } = requestWith({ replaced: true });
    const response = await request.put('/applications/app/custom-data').send({ customData: next });

    expect(response.status).toEqual(400);
  });
});
