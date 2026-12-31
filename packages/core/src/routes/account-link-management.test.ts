import { ManagementApiScope, PredefinedScope } from '@logto/schemas';
import { pickDefault } from '@logto/shared/esm';
import { type Nullable } from '@silverhand/essentials';
import Koa from 'koa';
import Router from 'koa-router';
import request from 'supertest';

import { buildAccountLinkEventUnknownError } from '#src/errors/RequestError/account-link.js';
import koaErrorHandler from '#src/middleware/koa-error-handler.js';
import koaI18next from '#src/middleware/koa-i18next.js';
import { registerManagementApiPolicyEnforcer } from '#src/middleware/koa-management-api-permission.js';
import { type AccountLinkEvent } from '#src/queries/account-link-attempts.js';
import { MockTenant } from '#src/test-utils/tenant.js';

import type { ManagementApiRouter } from './types.js';

const { jest } = import.meta;

type Answer = { status: number; body: unknown; headers: Record<string, string> };

const event: AccountLinkEvent = {
  eventId: 'event-1',
  userId: 'user-1',
  way: 'google',
  email: 'somebody@example.test',
  committedAt: '2020-02-02T03:04:05.000007Z',
};
const attempts = {
  findEvents: jest.fn(async (..._: unknown[]) => [event]),
  acknowledge: jest.fn(async (..._: unknown[]) => {
    // Nothing comes back
  }),
  cleanUp: jest.fn(),
};
const gates = {
  beginRound: jest.fn(async () => 7),
  open: jest.fn(async (_: number): Promise<Nullable<number>> => Date.UTC(2020, 1, 2, 3, 4, 5)),
  close: jest.fn(),
};
const accountLinkManagementRoutes = await pickDefault(import('./account-link-management.js'));

const config = {
  target: 'google',
  applicationId: 'website-app',
  receiverId: 'receiver-app',
  returnUrl: 'https://app.example.test/profile',
};
const all = new Set<string>([PredefinedScope.All]);
const receiver = { type: 'app' as const, id: config.receiverId, scopes: all };

/** With the check of the permissions that the real router has, for who asks. */
const createRequest = (
  tenantId: string,
  auth: { type: 'app' | 'user'; id: string; scopes: Set<string> } = receiver,
  accountLink?: typeof config
) => {
  const tenantContext = new MockTenant(undefined, {
    accountLinkAttempts: attempts,
    accountLinkGates: gates,
  });
  // eslint-disable-next-line @silverhand/fp/no-mutation -- the mock has one fixed ID
  tenantContext.id = tenantId;
  const router: ManagementApiRouter = new Router();
  router.use(async (ctx, next) => {
    ctx.auth = auth;
    return next();
  });
  registerManagementApiPolicyEnforcer(router);
  accountLinkManagementRoutes(router, tenantContext, accountLink);

  const app = new Koa();
  app.use(koaI18next()).use(koaErrorHandler());
  app.use(router.routes()).use(router.allowedMethods());
  return request(app.callback());
};
const requester = createRequest('default', receiver, config);

afterEach(() => {
  jest.clearAllMocks();
});

describe('the events of ACCOUNT_LINK_ONLY for their receiver', () => {
  it('are read from the start, 50 at most, and no cache keeps them', async () => {
    const answer: Answer = await requester.get('/account-link-events');

    expect({ status: answer.status, body: answer.body }).toEqual({ status: 200, body: [event] });
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(attempts.findEvents).toHaveBeenCalledWith({ limit: 50 });
  });

  it('go on behind the last one of the page before', async () => {
    await requester.get('/account-link-events').query({
      after: `${event.committedAt},${event.eventId}`,
      limit: '7',
    });
    expect(attempts.findEvents).toHaveBeenCalledWith({
      after: { committedAt: event.committedAt, eventId: event.eventId },
      limit: 7,
    });
  });

  it.each([
    ['0', 1],
    ['99', 50],
  ])('have a page of %s as one of %s', async (limit, used) => {
    await requester.get('/account-link-events').query({ limit });
    expect(attempts.findEvents).toHaveBeenCalledWith({ limit: used });
  });

  it.each([
    { limit: '100' },
    { limit: '-1' },
    { limit: 'x' },
    { after: '' },
    { after: event.committedAt },
    { after: `2020-02-02T03:04:05.000Z,${event.eventId}` },
    { after: `2020-13-02T03:04:05.000007Z,${event.eventId}` },
    { after: `${event.committedAt},event-1' or true` },
  ])('are not read with %o', async (query) => {
    await expect(requester.get('/account-link-events').query(query)).resolves.toMatchObject({
      status: 400,
    });
    expect(attempts.findEvents).not.toHaveBeenCalled();
  });

  it('are acknowledged by their ID alone', async () => {
    const path = '/account-link-events/event-1/acknowledgement';
    await expect(requester.post(path)).resolves.toMatchObject({ status: 204 });
    expect(attempts.acknowledge).toHaveBeenCalledWith('event-1');
    expect(attempts.cleanUp).toHaveBeenCalledTimes(1);

    attempts.acknowledge.mockRejectedValueOnce(buildAccountLinkEventUnknownError());
    await expect(requester.post(path)).resolves.toMatchObject({ status: 404 });
  });
});

const put = async (body: Record<string, unknown>): Promise<Answer> =>
  requester.put('/account-link-gate').send(body);

describe('the gate of ACCOUNT_LINK_ONLY for the same receiver', () => {
  it('gives the number of a new round', async () => {
    const answer: Answer = await requester.post('/account-link-gate/rounds');
    expect({ status: answer.status, body: answer.body }).toEqual({
      status: 201,
      body: { round: 7 },
    });
  });

  it('opens with a number and says until when', async () => {
    const { status, body } = await put({ open: true, round: 7 });
    expect({ status, body }).toEqual({
      status: 200,
      body: { openUntil: '2020-02-02T03:04:05.000Z' },
    });
    expect(gates.open).toHaveBeenCalledWith(7);
  });

  it('says no to a round that does not count any more', async () => {
    gates.open.mockResolvedValueOnce(null);
    const { status, body } = await put({ open: true, round: 6 });
    expect(status).toBe(409);
    expect(body).toMatchObject({ code: 'user.account_link_round_over' });
    expect(body).not.toHaveProperty('openUntil');
  });

  it.each([{ open: false }, { open: false, round: 1 }])('closes always: %o', async (body) => {
    await expect(put(body)).resolves.toMatchObject({ status: 200, body: { openUntil: null } });
    expect(gates.close).toHaveBeenCalledTimes(1);
    expect(gates.open).not.toHaveBeenCalled();
  });

  it.each([
    {},
    { open: true },
    { open: true, round: '7' },
    { open: true, round: 1.5 },
    { round: 7 },
  ])('does nothing with %o', async (body) => {
    await expect(put(body)).resolves.toMatchObject({ status: 400 });
    expect(gates.open).not.toHaveBeenCalled();
    expect(gates.close).not.toHaveBeenCalled();
  });
});

describe('who can write the gate', () => {
  const user = { ...receiver, type: 'user' as const };

  it.each([
    ['another machine with `all`', { ...receiver, id: 'other-machine' }, config],
    [
      'the application that hands the users over',
      { ...receiver, id: config.applicationId },
      config,
    ],
    ['a user with `all`', { ...user, id: 'user-1' }, config],
    ['a user with the ID of the receiver', user, config],
    [
      'the receiver without `all`',
      { ...receiver, scopes: new Set<string>([ManagementApiScope.UpdateUsers]) },
      config,
    ],
    ['the receiver, without the configuration', receiver, undefined],
    ['an ID that is empty, without the configuration', { ...receiver, id: '' }, undefined],
  ])('not %s', async (_, auth, accountLink) => {
    const app = createRequest('default', auth, accountLink);
    const answers = await Promise.all([
      app.post('/account-link-gate/rounds'),
      app.put('/account-link-gate').send({ open: true, round: 7 }),
      app.put('/account-link-gate').send({ open: false }),
    ]);

    expect(answers.map(({ status }) => status)).toEqual([403, 403, 403]);
    for (const mock of Object.values(gates)) {
      expect(mock).not.toHaveBeenCalled();
    }
  });

  it('but the events are there without the configuration: some may still be waiting', async () => {
    const app = createRequest('default', receiver);
    const [list, acknowledged] = await Promise.all([
      app.get('/account-link-events'),
      app.post('/account-link-events/event-1/acknowledgement'),
    ]);
    expect([list.status, acknowledged.status]).toEqual([200, 204]);
  });
});

describe('the events and the gate in another tenant than `default`', () => {
  it('are not there', async () => {
    const other = createRequest('other', receiver, config);
    const answers = await Promise.all([
      other.get('/account-link-events'),
      other.post('/account-link-events/event-1/acknowledgement'),
      other.post('/account-link-gate/rounds'),
      other.put('/account-link-gate').send({ open: true, round: 7 }),
      other.put('/account-link-gate').send({ open: false }),
    ]);

    expect(answers.map(({ status }) => status)).toEqual([403, 404, 403, 403, 403]);
    for (const mock of [...Object.values(attempts), ...Object.values(gates)]) {
      expect(mock).not.toHaveBeenCalled();
    }
  });
});
