/* eslint-disable max-lines -- every rule of the attempts against one database */
/**
 * AtomiCloud fork: the attempts to connect a social account, against a real Postgres and with the
 * database role of a tenant. Runs only when `ACCOUNT_LINK_ATTEMPT_TEST_DB_URL` points to a seeded
 * database (`fork/harness/connect-google.sh` makes one, and proves that each rule has a red test).
 */
import { adminTenantId, defaultTenantId, type Identity, type JsonObject } from '@logto/schemas';
import { generateStandardId } from '@logto/shared';
import { type Nullable } from '@silverhand/essentials';
import {
  createInterceptorsPreset,
  createPool,
  sql,
  UniqueIntegrityConstraintViolationError,
  type DatabasePool,
} from '@silverhand/slonik';

import RequestError from '#src/errors/RequestError/index.js';

import { AccountLinkAttemptQueries } from './account-link-attempts.js';
import { AccountLinkGateQueries } from './account-link-gates.js';
import { AccountLinkLaunchQueries } from './account-link-launches.js';
import { createUserQueries } from './user.js';

const { jest } = import.meta;

// Some of these wait for a lock on purpose
jest.setTimeout(30_000);

const databaseUrl = process.env.ACCOUNT_LINK_ATTEMPT_TEST_DB_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

const target = 'google';
const indexName = 'users__identities_google_user_id';
const expired = { code: 'user.account_link_expired', status: 403 };
const startAgain = { code: 'user.account_link_start_again', status: 403 };
const tryAgain = { code: 'user.account_link_try_again', status: 503 };
const rounds = Array.from({ length: 25 }, (_, index) => index);
const pause = async (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
const readIdentity = ({ social }: { social: JsonObject }): Identity => ({
  userId: String(social.sub),
  details: { id: String(social.sub) },
});

/** A session belongs to one user. Whoever hands a value in ends the grants of the same session. */
const sessionOf = (userId: string) => `session of ${userId}`;

const statusOf = (results: Array<PromiseSettledResult<unknown>>) =>
  results
    .map(({ status }) => status)
    .slice()
    .sort();
const reasonOf = (results: Array<PromiseSettledResult<unknown>>) =>
  results.find((result): result is PromiseRejectedResult => result.status === 'rejected')?.reason;

const signIn = async (
  queries: ReturnType<typeof createUserQueries>,
  id: string,
  details: JsonObject
) =>
  queries.updateUserWithNewSocialIdentity(
    id,
    { google: { userId: `sub-${id}`, details } },
    { name: 'signed in' }
  );

/* eslint-disable no-await-in-loop -- one race after the other */
describeWithDatabase('the attempts to connect a social account (Postgres)', () => {
  /* eslint-disable @silverhand/fp/no-let, @silverhand/fp/no-mutation */
  let admin: DatabasePool;
  let pool: DatabasePool;
  let attempts: AccountLinkAttemptQueries;
  let gates: AccountLinkGateQueries;
  let launches: AccountLinkLaunchQueries;
  let users: ReturnType<typeof createUserQueries>;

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
    users = createUserQueries(pool, target);
  });
  /* eslint-enable @silverhand/fp/no-let, @silverhand/fp/no-mutation */

  afterAll(async () => {
    await admin.query(sql`delete from users where id like 'link-%'`);
    await pool.end();
    await admin.end();
  });

  const createUser = async (identities: Record<string, Identity> = {}) => {
    const id = `link-${generateStandardId()}`;
    await admin.query(sql`
      insert into users (tenant_id, id, primary_email, identities)
      values (${defaultTenantId}, ${id}, ${`${id}@example.test`}, ${JSON.stringify(identities)}::jsonb)
    `);
    return { id, email: `${id}@example.test` };
  };
  type TestUser = Awaited<ReturnType<typeof createUser>>;

  const writeGoogle = async (id: string, userId: string) =>
    users.updateUserById(id, { identities: { google: { userId } } });

  beforeEach(async () => {
    await gates.open(await gates.beginRound());
  });

  /** The user comes from the application, and the page hands the value in. */
  const handOver = async (userId: string, sessionUid: string) => {
    const redeemed = await launches.redeem({
      userId,
      sessionUid,
      target,
      launch: await launches.create(userId, target),
    });
    const launchId =
      redeemed.result === 'granted' &&
      (await launches.findIdByGrant(redeemed.grant, { userId, sessionUid }));

    if (!launchId) {
      throw new Error(`no grant: ${redeemed.result}`);
    }

    return launchId;
  };

  const start = async (
    { id: userId, email }: TestUser,
    sessionUid = sessionOf(userId),
    launchId = ''
  ) =>
    attempts.start({
      id: generateStandardId(),
      userId,
      sessionUid,
      target,
      launchId: launchId || (await handOver(userId, sessionUid)),
      email,
      codeRecord: { id: generateStandardId(), data: { verified: false } },
    });

  /** An attempt with both proofs: only the write is left. */
  const prepare = async (
    user: TestUser,
    sub: string = generateStandardId(),
    sessionUid?: string
  ) => {
    const attempt = await start(user, sessionUid);
    await attempts.setCodeVerified(attempt.id, user.id, {
      id: attempt.codeVerificationId,
      data: { verified: true },
    });
    const socialVerificationId = generateStandardId();
    await attempts.startSocial(attempt.id, user.id, { id: socialVerificationId, data: {} });
    await attempts.setSocialVerified(attempt.id, user.id, {
      id: socialVerificationId,
      data: { sub },
    });

    return {
      id: attempt.id,
      launchId: String(attempt.launchId),
      userId: user.id,
      sessionUid: attempt.sessionUid,
      target,
      socialVerificationId,
      codeVerificationId: attempt.codeVerificationId,
      readIdentity,
    };
  };
  type Prepared = Awaited<ReturnType<typeof prepare>>;

  const google = async (userId: string) => {
    const { identities } = await users.findUserById(userId);
    return identities.google?.userId;
  };
  const state = async ({ id }: Pick<Prepared, 'id'>) =>
    (await admin.maybeOneFirst<string>(sql`
      select case
        when committed_at is not null then 'committed'
        when email is not null and created_at > clock_timestamp() - interval '10 minutes' then 'open'
        else 'over'
      end
      from account_link_attempts where id = ${id}
    `)) ?? 'unknown';
  const row = async (id: string) =>
    admin.maybeOne<{ email: Nullable<string>; committedAt: Nullable<number> }>(
      sql`select email, committed_at from account_link_attempts where id = ${id}`
    );
  const noticeEmail = async (id: string) =>
    admin.oneFirst<Nullable<string>>(
      sql`select notice_email from account_link_attempts where id = ${id}`
    );
  const countProofs = async ({ codeVerificationId, socialVerificationId }: Prepared) =>
    admin.oneFirst<number>(sql`
      select count(*)::int from verification_records
      where id in (${codeVerificationId}, ${socialVerificationId})
    `);
  const makeOlder = async (id: string, age: string) =>
    admin.query(sql`
      update account_link_attempts set created_at = clock_timestamp() - ${age}::interval where id = ${id}
    `);
  const setAcknowledged = async (id: string, age: string) =>
    admin.query(sql`
      update account_link_attempts set acknowledged_at = clock_timestamp() - ${age}::interval where id = ${id}
    `);
  const untilSomebodyWaits = async () => {
    for (const _ of Array.from({ length: 500 })) {
      const waiting = await admin.oneFirst<number>(
        sql`select count(*)::int from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`
      );
      if (waiting > 0) {
        return;
      }
      await pause(20);
    }
    throw new Error('nobody waits for a lock');
  };
  const expectNothingWritten = async (prepared: Prepared) => {
    await expect(google(prepared.userId)).resolves.toBeUndefined();
    await expect(row(prepared.id)).resolves.toMatchObject({ committedAt: null });
    await expect(countProofs(prepared)).resolves.toBe(2);
  };

  describe('the write', () => {
    it('writes the link and the commit record, uses up both proofs and empties the address', async () => {
      const user = await createUser({ github: { userId: 'hub' } });
      const prepared = await prepare(user, 'sub-whole-way');
      await expect(row(prepared.id)).resolves.toMatchObject({ email: user.email });
      await expect(state(prepared)).resolves.toBe('open');

      const written = await attempts.commit(prepared);

      expect(written.identities).toEqual({
        github: { userId: 'hub' },
        google: { userId: 'sub-whole-way', details: { id: 'sub-whole-way' } },
      });
      await expect(countProofs(prepared)).resolves.toBe(0);
      await expect(row(prepared.id)).resolves.toEqual({
        email: null,
        committedAt: expect.any(Number) as number,
      });
      // The grant is used up with it
      await expect(attempts.commit(prepared)).rejects.toMatchObject(startAgain);
    });

    it('refuses proofs of another session, user, attempt or target', async () => {
      const prepared = await prepare(await createUser());
      const other = await prepare(await createUser());
      const sameUserElsewhere = await prepare(
        { id: prepared.userId, email: `${prepared.userId}@example.test` },
        undefined,
        'other session'
      );

      for (const wrong of [
        { sessionUid: 'other session' },
        { userId: other.userId },
        { launchId: other.launchId },
        { launchId: sameUserElsewhere.launchId },
        { launchId: 'never-there' },
      ]) {
        await expect(attempts.commit({ ...prepared, ...wrong })).rejects.toMatchObject(startAgain);
      }
      for (const wrong of [
        { sessionUid: 'other session', launchId: sameUserElsewhere.launchId },
        { userId: other.userId, sessionUid: other.sessionUid, launchId: other.launchId },
        { id: other.id },
        { id: sameUserElsewhere.id },
        { socialVerificationId: other.socialVerificationId },
        { socialVerificationId: sameUserElsewhere.socialVerificationId },
        { socialVerificationId: prepared.codeVerificationId },
        { target: 'github' },
      ]) {
        await expect(attempts.commit({ ...prepared, ...wrong })).rejects.toMatchObject(expired);
      }
      await expectNothingWritten(prepared);
      await expectNothingWritten(other);
    });

    it('refuses an attempt without its two checked proofs', async () => {
      const user = await createUser();
      const attempt = await start(user);
      const social = { id: generateStandardId(), data: {} };

      // No step can be made before the one before it
      await expect(attempts.startSocial(attempt.id, user.id, social)).rejects.toMatchObject(
        expired
      );
      await expect(attempts.setSocialVerified(attempt.id, user.id, social)).rejects.toMatchObject(
        expired
      );
      await attempts.setCodeVerified(attempt.id, user.id, {
        id: attempt.codeVerificationId,
        data: {},
      });
      await attempts.startSocial(attempt.id, user.id, social);

      const prepared = {
        ...attempt,
        launchId: String(attempt.launchId),
        socialVerificationId: social.id,
        readIdentity,
      };
      await expect(attempts.commit(prepared)).rejects.toMatchObject(expired);

      // The code was checked, Google was not; now the other way round
      await admin.query(sql`
        update account_link_attempts
        set code_verified_at = null, social_verified_at = now()
        where id = ${attempt.id}
      `);
      await expect(attempts.commit(prepared)).rejects.toMatchObject(expired);
      await expectNothingWritten({ ...prepared, target });
    });

    it.each(['code', 'social'] as const)('refuses when the %s proof is gone', async (which) => {
      const prepared = await prepare(await createUser());
      await admin.query(sql`
        delete from verification_records
        where id = ${which === 'code' ? prepared.codeVerificationId : prepared.socialVerificationId}
      `);

      await expect(attempts.commit(prepared)).rejects.toMatchObject(expired);
      await expect(google(prepared.userId)).resolves.toBeUndefined();
      await expect(countProofs(prepared)).resolves.toBe(1);
      await expect(state(prepared)).resolves.toBe('open');
    });

    it('takes one step only once', async () => {
      const prepared = await prepare(await createUser(), 'sub-once');

      await expect(
        attempts.setSocialVerified(prepared.id, prepared.userId, {
          id: prepared.socialVerificationId,
          data: { sub: 'sub-somebody-else' },
        })
      ).rejects.toMatchObject(expired);
      await expect(
        attempts.setCodeVerified(prepared.id, prepared.userId, {
          id: prepared.codeVerificationId,
          data: {},
        })
      ).rejects.toMatchObject(expired);
      await expect(attempts.commit(prepared)).resolves.toMatchObject({
        identities: { google: { userId: 'sub-once' } },
      });
    });

    it('needs the provider again after a second start of that step', async () => {
      const prepared = await prepare(await createUser());
      const second = { id: generateStandardId(), data: {} };
      await attempts.startSocial(prepared.id, prepared.userId, second);

      await expect(attempts.commit(prepared)).rejects.toMatchObject(expired);
      await expect(
        attempts.commit({ ...prepared, socialVerificationId: second.id })
      ).rejects.toMatchObject(expired);
      await expect(countProofs(prepared)).resolves.toBe(1);
    });

    it('refuses an attempt that is older than 10 minutes, at every step', async () => {
      const prepared = await prepare(await createUser());
      await makeOlder(prepared.id, '9 minutes 50 seconds');
      await expect(attempts.findOpen(prepared)).resolves.toMatchObject({ id: prepared.id });
      await makeOlder(prepared.id, '10 minutes');

      await expect(attempts.commit(prepared)).rejects.toMatchObject(expired);
      await expect(attempts.findOpen(prepared)).resolves.toBeNull();
      await expect(
        attempts.startSocial(prepared.id, prepared.userId, { id: generateStandardId(), data: {} })
      ).rejects.toMatchObject(expired);
      await expectNothingWritten(prepared);
    });

    it('refuses when the email changed after the code', async () => {
      const prepared = await prepare(await createUser());
      await admin.query(sql`
        update users set primary_email = ${`new-${prepared.userId}@example.test`} where id = ${prepared.userId}
      `);

      await expect(attempts.commit(prepared)).rejects.toMatchObject(expired);
      await expectNothingWritten(prepared);
    });

    it('refuses an address that is not one mailbox, also of an attempt that is older than the rule', async () => {
      const user = await createUser();
      const email = `"a,b"${user.id}@example.test`;
      await admin.query(sql`update users set primary_email = ${email} where id = ${user.id}`);
      const prepared = await prepare({ ...user, email });

      await expect(attempts.commit(prepared)).rejects.toMatchObject(expired);
      await expectNothingWritten(prepared);
    });

    it('refuses to start with an address that is not the present email', async () => {
      const user = await createUser();

      await expect(start({ ...user, email: 'other@example.test' })).rejects.toMatchObject(expired);
      await expect(
        start({ id: 'link-nobody', email: user.email }, undefined, 'never-there')
      ).rejects.toMatchObject(expired);
    });

    it('never replaces a Google account that is there', async () => {
      const prepared = await prepare(await createUser({ google: { userId: 'sub-first' } }));

      await expect(attempts.commit(prepared)).rejects.toMatchObject({
        code: 'user.social_provider_already_linked',
        status: 422,
      });
      await expect(google(prepared.userId)).resolves.toBe('sub-first');
      await expect(countProofs(prepared)).resolves.toBe(2);
    });

    it('never changes the test account', async () => {
      const prepared = await prepare(await createUser());
      await admin.query(sql`
        update users set custom_data = '{"testAccount":true}'::jsonb where id = ${prepared.userId}
      `);

      await expect(attempts.commit(prepared)).rejects.toMatchObject({
        code: 'auth.forbidden',
        status: 403,
      });
      await expectNothingWritten(prepared);
    });

    it('writes nothing at all when the last step fails', async () => {
      const prepared = await prepare(await createUser());

      await expect(
        attempts.commit({
          ...prepared,
          readIdentity: () => {
            throw new Error('not a proof');
          },
        })
      ).rejects.toThrow('not a proof');
      await expectNothingWritten(prepared);
    });
  });

  describe('attempts', () => {
    it('has one attempt per user and session that can be committed: a new one ends the old', async () => {
      const user = await createUser();
      const old = await prepare(user);
      const elsewhere = await prepare(user, undefined, 'other session');
      const present = await start(user);

      const launchId = String(present.launchId);
      await expect(attempts.commit(old)).rejects.toMatchObject(startAgain);
      await expect(attempts.commit({ ...old, launchId })).rejects.toMatchObject(expired);
      await expect(countProofs(old)).resolves.toBe(0);
      await expect(row(old.id)).resolves.toEqual({ email: null, committedAt: null });
      await expect(attempts.findOpen(old)).resolves.toBeNull();
      await expect(attempts.findOpen({ ...old, launchId })).resolves.toMatchObject({
        id: present.id,
      });
      await expect(state(elsewhere)).resolves.toBe('open');
    });

    it('ends with its hand-over: a new one of the same user and session does not go on with it', async () => {
      const user = await createUser();
      const old = await prepare(user);
      const launchId = await handOver(user.id, old.sessionUid);

      await expect(attempts.findOpen({ ...old, launchId })).resolves.toBeNull();
      await expect(attempts.commit({ ...old, launchId })).rejects.toMatchObject(expired);
      await expectNothingWritten(old);
    });

    it('has one of two attempts that start at the same moment', async () => {
      for (const _ of rounds) {
        const user = await createUser();
        const launchId = await handOver(user.id, sessionOf(user.id));
        await Promise.all([start(user, undefined, launchId), start(user, undefined, launchId)]);
        await expect(
          admin.oneFirst(
            sql`select count(*)::int from account_link_attempts where user_id = ${user.id} and email is not null`
          )
        ).resolves.toBe(1);
      }
    });

    it('goes away with the user', async () => {
      const prepared = await prepare(await createUser());
      await users.deleteUserById(prepared.userId);

      await expect(row(prepared.id)).resolves.toBeNull();
      await expect(countProofs(prepared)).resolves.toBe(0);
      await expect(
        admin.maybeOneFirst(
          sql`select 1 from account_link_launches where id = ${prepared.launchId}`
        )
      ).resolves.toBeNull();
    });

    it('empties the address of what is over, and waits for nobody', async () => {
      const over = await prepare(await createUser());
      const held = await prepare(await createUser());
      await makeOlder(over.id, '11 minutes');
      await makeOlder(held.id, '11 minutes');

      await admin.transaction(async (transaction) => {
        await transaction.query(
          sql`select 1 from account_link_attempts where id = ${held.id} for update`
        );
        await attempts.cleanUp();
      });

      await expect(row(over.id)).resolves.toMatchObject({ email: null });
      await expect(countProofs(over)).resolves.toBe(0);
      await expect(state(over)).resolves.toBe('over');
      await expect(row(held.id)).resolves.toMatchObject({ email: `${held.userId}@example.test` });
      await expect(countProofs(held)).resolves.toBe(2);
    });

    it.each(['31 days', '1 year'])(
      'never deletes a link that nobody acknowledged, also after %s',
      async (age) => {
        const committed = await prepare(await createUser());
        const over = await prepare(await createUser());
        const young = await prepare(await createUser());
        await attempts.commit(committed);
        await admin.query(sql`
          update account_link_attempts
          set created_at = clock_timestamp() - ${age}::interval,
            committed_at = clock_timestamp() - ${age}::interval
          where id = ${committed.id}
        `);
        await makeOlder(over.id, '25 hours');
        await makeOlder(young.id, '23 hours');

        await attempts.cleanUp();
        await expect(state(committed)).resolves.toBe('committed');
        await expect(noticeEmail(committed.id)).resolves.toBe(`${committed.userId}@example.test`);
        await expect(state(over)).resolves.toBe('unknown');
        await expect(state(young)).resolves.toBe('over');

        await attempts.acknowledge(committed.id);
        await setAcknowledged(committed.id, '29 days');
        await attempts.cleanUp();
        await expect(state(committed)).resolves.toBe('committed');

        await setAcknowledged(committed.id, '31 days');
        await attempts.cleanUp();
        await expect(state(committed)).resolves.toBe('unknown');
        // The link itself does not depend on the row
        await expect(google(committed.userId)).resolves.toBeDefined();
      }
    );
  });

  describe('races', () => {
    it('gives one Google account to one of two users', async () => {
      for (const round of rounds) {
        const sub = `sub-race-${round}`;
        const pair = await Promise.all([
          prepare(await createUser(), sub),
          prepare(await createUser(), sub),
        ]);
        const [one, other] = pair;
        const results = await Promise.allSettled([attempts.commit(one), attempts.commit(other)]);

        expect(statusOf(results)).toEqual(['fulfilled', 'rejected']);
        expect(reasonOf(results)).toBeInstanceOf(UniqueIntegrityConstraintViolationError);
        expect(reasonOf(results)).toMatchObject({ constraint: indexName });

        for (const [index, prepared] of pair.entries()) {
          const won = results[index]?.status === 'fulfilled';
          await expect(google(prepared.userId)).resolves.toBe(won ? sub : undefined);
          await expect(state(prepared)).resolves.toBe(won ? 'committed' : 'open');
        }
      }
    });

    it('gives one Google account to a sign-up or to a link, never to both', async () => {
      for (const round of rounds) {
        const sub = `sub-sign-up-${round}`;
        const prepared = await prepare(await createUser(), sub);
        const newUserId = `link-new-${round}`;
        const results = await Promise.allSettled([
          attempts.commit(prepared),
          users.insertUser({ id: newUserId, identities: { google: { userId: sub, details: {} } } }),
        ]);

        expect(statusOf(results)).toEqual(['fulfilled', 'rejected']);
        expect(reasonOf(results)).toMatchObject({ constraint: indexName });
        await expect(users.hasUserWithId(newUserId)).resolves.toBe(
          results[1].status === 'fulfilled'
        );
        await expect(state(prepared)).resolves.toBe(
          results[0].status === 'fulfilled' ? 'committed' : 'open'
        );
      }
    });

    it('stops every other writer of the same Google account as well', async () => {
      const sub = 'sub-taken';
      await createUser({ google: { userId: sub } });
      const other = await createUser();

      // The update of the Management API, and a sign-in that links
      await expect(
        users.updateUserById(other.id, { identities: { google: { userId: sub } } })
      ).rejects.toMatchObject({ constraint: indexName });
      await expect(
        users.updateUserWithNewSocialIdentity(
          other.id,
          { google: { userId: sub, details: { email: other.email } } },
          {}
        )
      ).rejects.toMatchObject({ constraint: indexName });
      await expect(google(other.id)).resolves.toBeUndefined();
    });

    it.each([
      ['a backslash', String.raw`sub\back\\slash\101\u00`, String.raw`sub\back\slash\101\u00`],
      ['letters outside ASCII', 'sub-é-名', 'sub-e-名'],
      ['another case', 'sub-Case', 'sub-case'],
      ['spaces', 'sub-space ', 'sub-space'],
    ])('takes the ID of the provider as it is: %s', async (_, sub, similar) => {
      const user = await createUser();
      const other = await createUser();

      await writeGoogle(user.id, sub);
      await expect(google(user.id)).resolves.toBe(sub);
      await expect(writeGoogle(other.id, sub)).rejects.toMatchObject({ constraint: indexName });
      await writeGoogle(other.id, similar);
      await expect(google(other.id)).resolves.toBe(similar);
    });

    it('takes the same Google account once in every tenant', async () => {
      const sub = 'sub-of-two-tenants';
      const insert = async (tenantId: string) =>
        admin.query(sql`
          insert into users (tenant_id, id, identities) values (
            ${tenantId}, ${`link-${generateStandardId()}`},
            ${JSON.stringify({ google: { userId: sub } })}::jsonb
          )
        `);

      await insert(defaultTenantId);
      await insert(adminTenantId);
      await expect(insert(defaultTenantId)).rejects.toMatchObject({ constraint: indexName });
      await expect(insert(adminTenantId)).rejects.toMatchObject({ constraint: indexName });
    });

    it('writes one attempt once, and one of two attempts of a user', async () => {
      for (const _ of rounds) {
        const user = await createUser();
        const first = await prepare(user);
        const second = await prepare(user, undefined, 'other session');
        const results = await Promise.allSettled([
          attempts.commit(first),
          attempts.commit(first),
          attempts.commit(second),
        ]);

        expect(statusOf(results)).toEqual(['fulfilled', 'rejected', 'rejected']);
        const states = await Promise.all([state(first), state(second)]);
        expect(states.slice().sort()).toEqual(['committed', 'open']);
      }
    });
  });

  describe('the time of the write', () => {
    it('counts when the lock is there, not when the request came', async () => {
      const prepared = await prepare(await createUser());
      await makeOlder(prepared.id, '9 minutes 59 seconds');

      const { write } = await admin.transaction(async (transaction) => {
        await transaction.query(sql`select 1 from users where id = ${prepared.userId} for update`);
        const write = Promise.allSettled([attempts.commit(prepared)]);
        await untilSomebodyWaits();
        await pause(1500);

        // Not awaited in here: it can only end when this transaction has ended
        return { write };
      });

      await expect(write).resolves.toMatchObject([{ status: 'rejected', reason: expired }]);
      await expect(state(prepared)).resolves.toBe('over');
      await expectNothingWritten(prepared);
    });
  });

  describe('two requests of one user at the same moment', () => {
    type Step = (prepared: Prepared, user: TestUser) => Promise<unknown>;
    const steps: Array<[string, Step]> = [
      ['a new attempt', async ({ launchId }, user) => start(user, undefined, launchId)],
      [
        'the checked code',
        async ({ id, userId, codeVerificationId }) =>
          attempts.setCodeVerified(id, userId, { id: codeVerificationId, data: {} }),
      ],
      [
        'the start at the provider',
        async ({ id, userId }) =>
          attempts.startSocial(id, userId, { id: generateStandardId(), data: {} }),
      ],
      [
        'the answer of the provider',
        async ({ id, userId, socialVerificationId }) =>
          attempts.setSocialVerified(id, userId, { id: socialVerificationId, data: {} }),
      ],
      ['the write', async (prepared) => attempts.commit(prepared)],
    ];

    // Both sides are held, there is no luck in it: another request has the user's row and goes on to
    // the attempt and its proofs. A step that had one of those already would end one of the two.
    it.each(steps)('%s holds nothing while it waits for the user', async (_, step) => {
      const user = await createUser();
      const prepared = await prepare(user);

      const { waiting } = await admin.transaction(async (transaction) => {
        await transaction.query(sql`select 1 from users where id = ${user.id} for update`);
        const waiting = Promise.allSettled([step(prepared, user)]);
        await untilSomebodyWaits();
        await transaction.query(
          sql`select 1 from account_link_attempts where id = ${prepared.id} for update nowait`
        );
        await transaction.query(sql`
          select 1 from verification_records
          where id in (${prepared.codeVerificationId}, ${prepared.socialVerificationId})
          for update nowait
        `);

        return { waiting };
      });

      // Refused or not is another test. No error of the database here.
      const reason: unknown = reasonOf(await waiting);
      expect(reason === undefined || reason instanceof RequestError).toBe(true);
    });

    it('cleans up without waiting for a proof that somebody holds', async () => {
      const over = await prepare(await createUser());
      await makeOlder(over.id, '11 minutes');

      const first = await admin.transaction(async (transaction) => {
        await transaction.query(
          sql`select 1 from verification_records where id = ${over.socialVerificationId} for update`
        );
        return Promise.race([
          attempts.cleanUp().then(() => 'done'),
          pause(3000).then(() => 'waits'),
        ]);
      });

      expect(first).toBe('done');
      await expect(row(over.id)).resolves.toMatchObject({ email: null });
      await expect(countProofs(over)).resolves.toBe(1);
    });
  });

  describe('a sign-in that links Google to a user that is there', () => {
    it.each([
      ['another address', { email: 'other@example.test' }],
      ['an address that Google did not check', {}],
    ])('is refused with %s', async (_, details) => {
      const user = await createUser();

      await expect(signIn(users, user.id, details)).rejects.toMatchObject({
        code: 'auth.forbidden',
        status: 403,
      });
      await expect(users.findUserById(user.id)).resolves.toMatchObject({
        name: null,
        identities: {},
      });
    });

    it('is refused when the user has no email', async () => {
      const user = await createUser();
      await admin.query(sql`update users set primary_email = null where id = ${user.id}`);

      await expect(signIn(users, user.id, {})).rejects.toMatchObject({ status: 403 });
      await expect(signIn(users, user.id, { email: user.email })).rejects.toMatchObject({
        status: 403,
      });
    });

    it('links with the email of the user, also in other letters, and again later', async () => {
      const user = await createUser();

      await signIn(users, user.id, { email: user.email.toUpperCase() });
      await expect(google(user.id)).resolves.toBe(`sub-${user.id}`);
      // The address at Google changed since: the link is there already
      await expect(signIn(users, user.id, { email: 'new@example.test' })).resolves.toBeDefined();
    });

    it('is as upstream without the switch', async () => {
      const user = await createUser();

      await signIn(createUserQueries(pool), user.id, { email: 'other@example.test' });
      await expect(google(user.id)).resolves.toBe(`sub-${user.id}`);
    });
  });
});
/* eslint-enable no-await-in-loop */
/* eslint-enable max-lines */
