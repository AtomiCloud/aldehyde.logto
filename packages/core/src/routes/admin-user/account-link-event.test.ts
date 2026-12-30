import { type User } from '@logto/schemas';
import { pickDefault } from '@logto/shared/esm';

import {
  buildAccountLinkEventStateError,
  buildAccountLinkEventUnknownError,
  buildAccountLinkTryAgainError,
} from '#src/errors/RequestError/account-link.js';
import RequestError from '#src/errors/RequestError/index.js';
import { type AccountLinkAttemptQueries } from '#src/queries/account-link-attempts.js';
import { MockTenant } from '#src/test-utils/tenant.js';
import { createRequester } from '#src/utils/test-utils.js';

const { jest } = import.meta;

type Answer = { status: number; body: unknown };
type State = Awaited<ReturnType<AccountLinkAttemptQueries['getState']>>;

const getState = jest.fn(async (..._: unknown[]): Promise<State> => ({ state: 'open' }));
const acknowledge = jest.fn(async (..._: unknown[]) => {
  // Nothing comes back
});
const cleanUp = jest.fn();
const adminUserAccountLinkEventRoutes = await pickDefault(import('./account-link-event.js'));

const user: Pick<User, 'id'> = { id: 'user-1' };
const path = `/users/${user.id}/account-link-events/event-1`;

describe('the events of ACCOUNT_LINK_ONLY for the receiver of the notice', () => {
  const requester = createRequester({
    authedRoutes: adminUserAccountLinkEventRoutes,
    tenantContext: new MockTenant(undefined, {
      accountLinkAttempts: { getState, acknowledge, cleanUp },
    }),
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('answers a committed event with its time', async () => {
    const committedAt = Date.UTC(2020, 1, 2, 3, 4, 5);
    getState.mockResolvedValueOnce({ state: 'committed', committedAt });
    const answer: Answer = await requester.get(path);

    expect({ status: answer.status, body: answer.body }).toEqual({
      status: 200,
      body: { state: 'committed', committedAt: '2020-02-02T03:04:05.000Z' },
    });
    expect(getState).toHaveBeenCalledWith('user-1', 'event-1');
  });

  it.each(['open', 'over', 'unknown'] as const)('answers %s and nothing more', async (state) => {
    getState.mockResolvedValueOnce({ state });
    const answer: Answer = await requester.get(path);

    expect({ status: answer.status, body: answer.body }).toEqual({ status: 200, body: { state } });
  });

  it.each([
    ['a user that is gone', new RequestError({ code: 'user.user_not_exist', status: 404 }), 404],
    ['a lock that is not free', buildAccountLinkTryAgainError(), 503],
  ])('gives no state for %s', async (_, error, status) => {
    getState.mockRejectedValueOnce(error);
    const answer = await requester.get(path);

    expect(answer.status).toBe(status);
    expect(answer.body).not.toHaveProperty('state');
  });

  it.each(['committed', 'over'] as const)('takes the acknowledgement of %s', async (state) => {
    await expect(requester.post(`${path}/acknowledgement`).send({ state })).resolves.toMatchObject({
      status: 204,
    });
    expect(acknowledge).toHaveBeenCalledWith('user-1', 'event-1', state);
  });

  it.each([{ state: 'open' }, { state: 'unknown' }, {}])(
    'takes no acknowledgement of %o',
    async (body) => {
      const { status } = await requester.post(`${path}/acknowledgement`).send(body);

      expect(status).toBe(400);
      expect(acknowledge).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['another state', buildAccountLinkEventStateError(), 409],
    ['an unknown event', buildAccountLinkEventUnknownError(), 404],
  ])('says no to the acknowledgement of %s', async (_, error, status) => {
    acknowledge.mockRejectedValueOnce(error);

    await expect(
      requester.post(`${path}/acknowledgement`).send({ state: 'over' })
    ).resolves.toMatchObject({ status });
    // The two kinds of 404 differ in their code, see `user.user_not_exist` above
    expect(error.code).toMatch(/^user\.account_link_event_/);
  });
});

describe('the events of ACCOUNT_LINK_ONLY in another tenant than `default`', () => {
  // The real queries over an empty database: a look for the user would say that it is gone
  const tenant = new MockTenant();
  const requester = createRequester({
    authedRoutes: adminUserAccountLinkEventRoutes,
    tenantContext: tenant,
  });

  it('are all unknown, for every user', async () => {
    const answer: Answer = await requester.get(path);

    expect(tenant.queries.accountLinkAttempts.tenantId).toBe(tenant.id);
    expect({ status: answer.status, body: answer.body }).toEqual({
      status: 200,
      body: { state: 'unknown' },
    });
  });

  it('are not acknowledged, and nobody is called gone', async () => {
    const acknowledge = tenant.queries.accountLinkAttempts.acknowledge('user-1', 'event-1', 'over');
    await expect(acknowledge).rejects.toMatchObject({ code: 'user.account_link_event_unknown' });
    await expect(
      requester.post(`${path}/acknowledgement`).send({ state: 'over' })
    ).resolves.toMatchObject({ status: 404 });
  });
});
