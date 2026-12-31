/* eslint-disable max-lines -- the hand-over, the gate and the events against one database */
/**
 * AtomiCloud fork: who is handed over, whether a link can be written now, and what the receiver of the
 * events gets, against a real Postgres and with the database role of a tenant. Like
 * `account-link-attempts.database.test.ts`, only when `ACCOUNT_LINK_LAUNCH_TEST_DB_URL` is set.
 */
import { defaultTenantId, type Identity, type JsonObject } from '@logto/schemas';
import { generateStandardId } from '@logto/shared';
import { type Nullable } from '@silverhand/essentials';
import {
  createInterceptorsPreset,
  createPool,
  sql,
  type CommonQueryMethods,
  type DatabasePool,
} from '@silverhand/slonik';

import { AccountLinkAttemptQueries } from './account-link-attempts.js';
import { AccountLinkGateQueries } from './account-link-gates.js';
import { AccountLinkLaunchQueries } from './account-link-launches.js';

const { jest } = import.meta;

// Some of these wait for a lock on purpose
jest.setTimeout(30_000);

const databaseUrl = process.env.ACCOUNT_LINK_LAUNCH_TEST_DB_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

const target = 'google';
const startAgain = { code: 'user.account_link_start_again', status: 403 };
const tryAgain = { code: 'user.account_link_try_again', status: 503 };
const rounds = Array.from({ length: 25 }, (_, index) => index);
const readIdentity = ({ social }: { social: JsonObject }): Identity => ({
  userId: String(social.sub),
});

/* eslint-disable no-await-in-loop -- one race after the other */
describeWithDatabase('the hand-over, the gate and the events of an account link (Postgres)', () => {
  /* eslint-disable @silverhand/fp/no-let, @silverhand/fp/no-mutation */
  let admin: DatabasePool;
  let pool: DatabasePool;
  let attempts: AccountLinkAttemptQueries;
  let gates: AccountLinkGateQueries;
  let launches: AccountLinkLaunchQueries;

  beforeAll(async () => {
    const options = { interceptors: createInterceptorsPreset() };
    admin = await createPool(databaseUrl ?? '', options);
    const role = await admin.one<{ dbUser: string; dbUserPassword: string }>(
      sql`select db_user, db_user_password from tenants where id = ${defaultTenantId}`
    );
    const url = new URL(databaseUrl ?? '');
    url.username = role.dbUser;
    url.password = role.dbUserPassword;
    pool = await createPool(url.href, options);
    attempts = new AccountLinkAttemptQueries(pool);
    gates = new AccountLinkGateQueries(pool);
    launches = new AccountLinkLaunchQueries(pool);
  });
  /* eslint-enable @silverhand/fp/no-let, @silverhand/fp/no-mutation */

  beforeEach(async () => {
    await admin.query(sql`delete from users where id like 'hand-%'`);
    await admin.query(sql`delete from account_link_gates`);
    await gates.open(await gates.beginRound());
  });

  afterAll(async () => {
    await admin.query(sql`delete from users where id like 'hand-%'`);
    await admin.query(sql`delete from account_link_gates`);
    await pool.end();
    await admin.end();
  });

  const createUser = async () => {
    const id = `hand-${generateStandardId()}`;
    await admin.query(sql`
      insert into users (tenant_id, id, primary_email)
      values (${defaultTenantId}, ${id}, ${`${id}@example.test`})
    `);
    return id;
  };
  const redeem = async (launch: string, userId: string, sessionUid = 'session') =>
    launches.redeem({ userId, sessionUid, target, launch });
  const grantOf = (redeemed: Awaited<ReturnType<typeof redeem>>) =>
    redeemed.result === 'granted' ? redeemed.grant : '';
  const getGrant = async (userId: string, sessionUid?: string) =>
    grantOf(await redeem(await launches.create(userId, target), userId, sessionUid));
  const isAlive = async (grant: string, userId: string, sessionUid = 'session') =>
    Boolean(await launches.findIdByGrant(grant, { userId, sessionUid }));
  const redeemedAt = async (userId: string) =>
    admin.oneFirst<Nullable<number>>(
      sql`select redeemed_at from account_link_launches where user_id = ${userId}`
    );
  const untilSomebodyWaits = async () => {
    for (const _ of Array.from({ length: 500 })) {
      const waiting = await admin.oneFirst<number>(
        sql`select count(*)::int from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`
      );
      if (waiting > 0) {
        return;
      }
      await new Promise((resolve) => {
        setTimeout(resolve, 20);
      });
    }
    throw new Error('nobody waits for a lock');
  };
  /** What `run` gives when somebody holds the lock of `hold` and lets go only while it waits. */
  const waitBehind = async <T>(
    hold: (transaction: CommonQueryMethods) => Promise<unknown>,
    run: () => Promise<T>
  ) => {
    const { running } = await admin.transaction(async (transaction) => {
      await hold(transaction);
      const running = Promise.allSettled([run()]);
      await untilSomebodyWaits();
      // Not awaited in here: it can only end when this transaction has ended
      return { running };
    });
    const [result] = await running;
    return result;
  };

  /** Everything but the write is done. Each user has a session of their own, as in real life. */
  const prepare = async (userId: string, sessionUid = `session of ${userId}`) => {
    const launchId = await launches.findIdByGrant(await getGrant(userId, sessionUid), {
      userId,
      sessionUid,
    });
    const owner = { userId, sessionUid, target, launchId: String(launchId) };
    const { id, codeVerificationId } = await attempts.start({
      ...owner,
      id: generateStandardId(),
      email: `${userId}@example.test`,
      codeRecord: { id: generateStandardId(), data: {} },
    });
    const social = { id: generateStandardId(), data: { sub: userId } };
    await attempts.setCodeVerified(id, userId, { id: codeVerificationId, data: {} });
    await attempts.startSocial(id, userId, social);
    await attempts.setSocialVerified(id, userId, social);

    return { ...owner, id, socialVerificationId: social.id, readIdentity };
  };
  const isLinked = async (userId: string) =>
    admin.oneFirst<boolean>(sql`select identities ? 'google' from users where id = ${userId}`);

  describe('the hand-over', () => {
    it('gives a grant to the same user, for this session only, and stores no secret', async () => {
      const userId = await createUser();
      const other = await createUser();
      const launch = await launches.create(userId, target);
      const redeemed = await redeem(launch, userId);
      const grant = grantOf(redeemed);

      expect(launch).toMatch(/^[\w-]{43}$/);
      expect(grant).toMatch(/^[\w-]{43}$/);
      expect(grant).not.toBe(launch);
      expect(redeemed).toMatchObject({
        result: 'granted',
        expiresAt: expect.any(Number) as number,
      });
      const left = redeemed.result === 'granted' ? redeemed.expiresAt - Date.now() : 0;
      expect(left).toBeGreaterThan(9 * 60_000);
      expect(left).toBeLessThan(11 * 60_000);

      await expect(isAlive(grant, userId)).resolves.toBe(true);
      await expect(isAlive(grant, other)).resolves.toBe(false);
      await expect(isAlive(grant, userId, 'other session')).resolves.toBe(false);
      await expect(isAlive(launch, userId)).resolves.toBe(false);
      await expect(isAlive('', userId)).resolves.toBe(false);

      const stored = await admin.oneFirst<string>(
        sql`select row_to_json(l)::text from account_link_launches l where user_id = ${userId}`
      );
      expect(stored).not.toContain(launch);
      expect(stored).not.toContain(grant);
    });

    it('takes a value once, in time and for its target', async () => {
      const userId = await createUser();
      const launch = await launches.create(userId, target);
      await expect(redeem(launch, userId)).resolves.toMatchObject({ result: 'granted' });
      await expect(redeem(launch, userId)).resolves.toEqual({ result: 'start_again' });
      await expect(redeem('made up', userId)).resolves.toEqual({ result: 'start_again' });
      await expect(redeem(await launches.create(userId, 'github'), userId)).resolves.toEqual({
        result: 'start_again',
      });

      for (const [age, result] of [
        ['1 minute 50 seconds', 'granted'],
        ['2 minutes', 'start_again'],
      ] as const) {
        const someone = await createUser();
        const aged = await launches.create(someone, target);
        await admin.query(sql`
          update account_link_launches set created_at = clock_timestamp() - ${age}::interval
          where user_id = ${someone}
        `);
        await expect(redeem(aged, someone)).resolves.toMatchObject({ result });
      }
    });

    it('ends a grant after 10 minutes', async () => {
      const userId = await createUser();
      const grant = await getGrant(userId);
      const makeOlder = async (age: string) =>
        admin.query(sql`
          update account_link_launches set redeemed_at = clock_timestamp() - ${age}::interval
          where user_id = ${userId}
        `);

      await makeOlder('9 minutes 50 seconds');
      await expect(isAlive(grant, userId)).resolves.toBe(true);
      await makeOlder('10 minutes');
      await expect(isAlive(grant, userId)).resolves.toBe(false);
    });

    it('says "another user" once, uses the value up and gives nothing', async () => {
      const userId = await createUser();
      const other = await createUser();
      const launch = await launches.create(userId, target);

      await expect(redeem(launch, other)).resolves.toEqual({ result: 'other_user' });
      await expect(redeemedAt(userId)).resolves.not.toBeNull();
      await expect(redeem(launch, other)).resolves.toEqual({ result: 'start_again' });
      await expect(redeem(launch, userId)).resolves.toEqual({ result: 'start_again' });
      await expect(
        admin.oneFirst(sql`select grant_hash from account_link_launches where user_id = ${userId}`)
      ).resolves.toBeNull();
    });

    it('says "another user" of nothing but a good value with the gate open', async () => {
      const userId = await createUser();
      const other = await createUser();
      const old = await launches.create(userId, target);
      await admin.query(sql`
        update account_link_launches set created_at = clock_timestamp() - interval '2 minutes'
        where user_id = ${userId}
      `);
      await expect(redeem(old, other)).resolves.toEqual({ result: 'start_again' });
      await expect(redeem(await launches.create(userId, 'github'), other)).resolves.toEqual({
        result: 'start_again',
      });

      const launch = await launches.create(userId, target);
      await gates.close();
      await expect(redeem(launch, other)).resolves.toEqual({ result: 'closed' });
      // It was not used up: the right user can come when the gate is open again
      await gates.open(await gates.beginRound());
      await expect(redeem(launch, userId)).resolves.toMatchObject({ result: 'granted' });
    });

    it.each<[string, (userId: string) => Promise<string>, boolean?]>([
      ['a good value', async (userId) => launches.create(userId, target)],
      ['a value of another user', async () => launches.create(await createUser(), target)],
      ['a value that never was', async () => 'made up'],
      [
        'a good value with the gate closed',
        async (userId) => launches.create(userId, target),
        true,
      ],
    ])('ends the grants of the session before with %s', async (_, getLaunch, isClosed = false) => {
      const userId = await createUser();
      const before = await getGrant(userId);
      const elsewhere = await getGrant(userId, 'other session');
      const launch = await getLaunch(userId);
      if (isClosed) {
        await gates.close();
      }

      await redeem(launch, userId);

      await expect(isAlive(before, userId)).resolves.toBe(false);
      await expect(isAlive(elsewhere, userId, 'other session')).resolves.toBe(true);
    });

    it('gives one grant for a value that comes twice at the same moment', async () => {
      for (const _ of rounds) {
        const userId = await createUser();
        const launch = await launches.create(userId, target);
        const results = await Promise.all([
          redeem(launch, userId, 'one'),
          redeem(launch, userId, 'two'),
        ]);
        expect(
          results
            .map(({ result }) => result)
            .slice()
            .sort()
        ).toEqual(['granted', 'start_again']);
      }
    });

    it('tells at most one of two at the same moment that it is another user', async () => {
      for (const _ of rounds) {
        const launch = await launches.create(await createUser(), target);
        const [first, second] = [await createUser(), await createUser()];
        const results = await Promise.all([
          redeem(launch, first, 'one'),
          redeem(launch, second, 'two'),
        ]);
        expect(
          results
            .map(({ result }) => result)
            .slice()
            .sort()
        ).toEqual(['other_user', 'start_again']);
      }
    });

    it('looks at the value again when it got the lock', async () => {
      const userId = await createUser();
      const launch = await launches.create(userId, target);
      const result = await waitBehind(
        async (transaction) =>
          transaction.query(sql`
            update account_link_launches set redeemed_at = clock_timestamp() where user_id = ${userId}
          `),
        async () => redeem(launch, await createUser())
      );

      expect(result).toEqual({ status: 'fulfilled', value: { result: 'start_again' } });
    });

    it('clears what is older than a day', async () => {
      const userId = await createUser();
      await launches.create(userId, target);
      await admin.query(sql`
        update account_link_launches set created_at = clock_timestamp() - interval '25 hours'
        where user_id = ${userId}
      `);
      await launches.create(await createUser(), target);

      await expect(
        admin.oneFirst(
          sql`select count(*)::int from account_link_launches where user_id = ${userId}`
        )
      ).resolves.toBe(0);
    });
  });

  describe('the grant', () => {
    it('is needed for a new attempt and for the write, also when it ends in between', async () => {
      const userId = await createUser();
      const prepared = await prepare(userId);
      // Another tab of the same session came with a new value
      await getGrant(userId, prepared.sessionUid);

      await expect(attempts.commit(prepared)).rejects.toMatchObject(startAgain);
      await expect(
        attempts.start({
          ...prepared,
          id: generateStandardId(),
          email: `${userId}@example.test`,
          codeRecord: { id: generateStandardId(), data: {} },
        })
      ).rejects.toMatchObject(startAgain);
      await expect(isLinked(userId)).resolves.toBe(false);
    });

    it('can end while the write waits for it', async () => {
      const userId = await createUser();
      const prepared = await prepare(userId);
      const result = await waitBehind(
        async (transaction) =>
          transaction.query(sql`
            update account_link_launches set ended_at = clock_timestamp()
            where id = ${prepared.launchId}
          `),
        async () => attempts.commit(prepared)
      );

      expect(result).toMatchObject({ status: 'rejected', reason: startAgain });
      await expect(isLinked(userId)).resolves.toBe(false);
    });

    it('ends with the link', async () => {
      const userId = await createUser();
      const grant = await getGrant(userId);
      const launchId = await launches.findIdByGrant(grant, { userId, sessionUid: 'session' });
      await expect(isAlive(grant, userId)).resolves.toBe(true);

      const prepared = await prepare(userId, 'other session');
      await attempts.commit(prepared);

      await expect(
        admin.oneFirst(
          sql`select ended_at is not null from account_link_launches where id = ${prepared.launchId}`
        )
      ).resolves.toBe(true);
      // Only its own
      expect(launchId).not.toBe(prepared.launchId);
      await expect(isAlive(grant, userId)).resolves.toBe(true);
    });
  });

  const openUntil = async () =>
    admin.maybeOneFirst<number>(sql`select open_until from account_link_gates`);
  const makeRoundOlder = async (age: string) =>
    admin.query(
      sql`update account_link_gates set round_started_at = clock_timestamp() - ${age}::interval`
    );

  describe('the gate', () => {
    it('is closed until the first round opened it', async () => {
      await admin.query(sql`delete from account_link_gates`);
      await expect(gates.isOpen()).resolves.toBe(false);
      await expect(gates.open(1)).resolves.toBeNull();
      await gates.close();

      const round = await gates.beginRound();
      await expect(gates.isOpen()).resolves.toBe(false);
      await expect(gates.open(round)).resolves.toEqual(expect.any(Number));
      await expect(gates.isOpen()).resolves.toBe(true);
    });

    it('is open until 10 minutes after the START of the round, and again changes nothing', async () => {
      const round = await gates.beginRound();
      await makeRoundOlder('7 minutes');
      const until = await gates.open(round);

      expect(Number(until) - Date.now()).toBeGreaterThan(2 * 60_000);
      expect(Number(until) - Date.now()).toBeLessThan(4 * 60_000);
      await expect(gates.open(round)).resolves.toBe(until);
    });

    it('does not open for a round that took too long, and closes by itself', async () => {
      const round = await gates.beginRound();
      await makeRoundOlder('10 minutes');
      const before = await openUntil();
      await expect(gates.open(round)).resolves.toBeNull();
      await expect(openUntil()).resolves.toBe(before);

      await admin.query(sql`update account_link_gates set open_until = clock_timestamp()`);
      await expect(gates.isOpen()).resolves.toBe(false);
    });

    it('stays open while the next round runs', async () => {
      await gates.open(await gates.beginRound());
      const until = await openUntil();
      await gates.beginRound();

      expect(until).toEqual(expect.any(Number));
      await expect(openUntil()).resolves.toBe(until);
      await expect(gates.isOpen()).resolves.toBe(true);
    });

    it('opens for the last round only, and stays as it was for any other', async () => {
      const first = await gates.beginRound();
      const second = await gates.beginRound();
      expect(second).toBe(first + 1);
      const before = await openUntil();

      for (const wrong of [first, second + 1, 0, -1]) {
        await expect(gates.open(wrong)).resolves.toBeNull();
      }
      await expect(openUntil()).resolves.toBe(before);
      await expect(gates.open(second)).resolves.not.toBeNull();
    });

    it('is closed from any round, and every number given out before is used up', async () => {
      const early = await gates.beginRound();
      const own = await gates.beginRound();
      await gates.open(own);
      await gates.close();

      await expect(gates.isOpen()).resolves.toBe(false);
      await expect(gates.open(own)).resolves.toBeNull();
      await expect(gates.open(early)).resolves.toBeNull();
      await expect(gates.isOpen()).resolves.toBe(false);
      await expect(gates.open(await gates.beginRound())).resolves.not.toBeNull();
    });

    it('stops the write, and takes nothing away for the next try', async () => {
      const userId = await createUser();
      const prepared = await prepare(userId);
      await gates.close();

      await expect(attempts.commit(prepared)).rejects.toMatchObject(tryAgain);
      await expect(isLinked(userId)).resolves.toBe(false);
      await expect(attempts.findEvents({ limit: 50 })).resolves.toEqual([]);

      await gates.open(await gates.beginRound());
      await attempts.commit(prepared);
      await expect(isLinked(userId)).resolves.toBe(true);
    });

    it('that closes while a write waits for it stops that write', async () => {
      const userId = await createUser();
      const prepared = await prepare(userId);
      const result = await waitBehind(
        async (transaction) =>
          transaction.query(sql`update account_link_gates set open_until = null`),
        async () => attempts.commit(prepared)
      );

      expect(result).toMatchObject({ status: 'rejected', reason: tryAgain });
      await expect(isLinked(userId)).resolves.toBe(false);
    });

    it('closes only behind a write that saw it open, so the next look finds its event', async () => {
      const userId = await createUser();
      const prepared = await prepare(userId);

      const { closing } = await admin.transaction(async (transaction) => {
        // What the write holds from its look at the gate to its end
        await transaction.query(sql`select 1 from account_link_gates for share`);
        const closing = gates.close();
        await untilSomebodyWaits();
        return { closing };
      });
      await closing;

      await expect(attempts.commit(prepared)).rejects.toMatchObject(tryAgain);
    });
  });

  const link = async () => {
    const userId = await createUser();
    const prepared = await prepare(userId);
    await attempts.commit(prepared);
    return { userId, eventId: prepared.id };
  };
  const setCommittedAt = async (eventId: string, time: string) =>
    admin.query(
      sql`update account_link_attempts set committed_at = ${time}::timestamptz where id = ${eventId}`
    );

  describe('the events', () => {
    it('are the links that were written, with the address that got the code', async () => {
      const { userId, eventId } = await link();
      // Not one of these is a link
      await prepare(await createUser());

      await admin.query(
        sql`update users set primary_email = 'later@example.test' where id = ${userId}`
      );
      await expect(attempts.findEvents({ limit: 50 })).resolves.toEqual([
        {
          eventId,
          userId,
          way: target,
          email: `${userId}@example.test`,
          committedAt: expect.stringMatching(
            /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/
          ) as string,
        },
      ]);
    });

    it('come page by page, none twice and none left out, also within one microsecond', async () => {
      const links = await Promise.all(Array.from({ length: 7 }, async () => link()));
      const same = '2020-02-02T03:04:05.000007Z';
      await Promise.all(
        links.slice(0, 5).map(async ({ eventId }) => setCommittedAt(eventId, same))
      );
      // The same millisecond, one microsecond later
      await setCommittedAt(links[5]?.eventId ?? '', '2020-02-02T03:04:05.000008Z');

      const seen: string[] = [];
      const readFrom = async (
        after?: NonNullable<Parameters<typeof attempts.findEvents>[0]['after']>
      ): Promise<void> => {
        const page = await attempts.findEvents({ ...(after && { after }), limit: 2 });
        expect(page.length).toBeLessThanOrEqual(2);
        // eslint-disable-next-line @silverhand/fp/no-mutating-methods
        seen.push(...page.map(({ eventId }) => eventId));
        const last = page.at(-1);
        return last && readFrom(last);
      };
      await readFrom();

      expect(seen).toHaveLength(7);
      expect(seen.slice().sort()).toEqual(
        links
          .map(({ eventId }) => eventId)
          .slice()
          .sort()
      );
      expect(seen[5]).toBe(links[5]?.eventId);
      expect(seen[6]).toBe(links[6]?.eventId);
    });

    it('go with the acknowledgement, and so does the address; again is fine', async () => {
      const { userId, eventId } = await link();
      const read = async () =>
        admin.one<{ email: Nullable<string>; acknowledgedAt: Nullable<number> }>(sql`
          select notice_email as email, acknowledged_at from account_link_attempts where id = ${eventId}
        `);
      await expect(read()).resolves.toEqual({
        email: `${userId}@example.test`,
        acknowledgedAt: null,
      });

      await attempts.acknowledge(eventId);
      const first = await read();
      expect(first).toEqual({ email: null, acknowledgedAt: expect.any(Number) as number });
      await expect(attempts.findEvents({ limit: 50 })).resolves.toEqual([]);

      await attempts.acknowledge(eventId);
      await expect(read()).resolves.toEqual(first);
      await expect(isLinked(userId)).resolves.toBe(true);
    });

    it('that never were are not acknowledged', async () => {
      const unknown = { code: 'user.account_link_event_unknown', status: 404 };
      const pending = await prepare(await createUser());
      const gone = await link();
      await admin.query(sql`delete from users where id = ${gone.userId}`);

      for (const id of [pending.id, gone.eventId, 'never-there']) {
        await expect(attempts.acknowledge(id)).rejects.toMatchObject(unknown);
      }
      // Still good to be linked
      await attempts.commit(pending);
    });
  });
});
/* eslint-enable no-await-in-loop */
/* eslint-enable max-lines */
