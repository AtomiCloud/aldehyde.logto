/* eslint-disable max-lines -- every rule of the attempts against one database */
/**
 * AtomiCloud fork: the attempts to connect a social account, against a real Postgres and with the
 * database role of a tenant. Runs only when `ACCOUNT_LINK_TEST_DB_URL` points to a seeded database
 * (`fork/harness/connect-google.sh` makes one, and proves that each rule has a red test).
 */
import { adminTenantId, defaultTenantId, type Identity, type JsonObject } from '@logto/schemas';
import { generateStandardId } from '@logto/shared';
import {
  createInterceptorsPreset,
  createPool,
  sql,
  UniqueIntegrityConstraintViolationError,
  type DatabasePool,
} from '@silverhand/slonik';

import RequestError from '#src/errors/RequestError/index.js';

import { AccountLinkAttemptQueries } from './account-link-attempts.js';
import { createUserQueries } from './user.js';

const { jest } = import.meta;

// Some of these wait for a lock on purpose
jest.setTimeout(30_000);

const databaseUrl = process.env.ACCOUNT_LINK_TEST_DB_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

const target = 'google';
const indexName = 'users__identities_google_user_id';
const expired = { code: 'user.account_link_expired', status: 403 };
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
    attempts = new AccountLinkAttemptQueries(pool, defaultTenantId);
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

  const start = async ({ id: userId, email }: TestUser, sessionUid = 'session') =>
    attempts.start({
      id: generateStandardId(),
      userId,
      sessionUid,
      target,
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
    await attempts.setNoticed(attempt.id, socialVerificationId);

    return {
      id: attempt.id,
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
  const state = async ({ userId, id }: Pick<Prepared, 'userId' | 'id'>) => {
    const { state } = await attempts.getState(userId, id);
    return state;
  };
  const row = async (id: string) =>
    admin.maybeOne<{ email: string | undefined; committedAt: number | undefined }>(
      sql`select email, committed_at from account_link_attempts where id = ${id}`
    );
  const acknowledgedAt = async (id: string) =>
    admin.oneFirst<number | undefined>(
      sql`select acknowledged_at from account_link_attempts where id = ${id}`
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
      await expect(attempts.getState(user.id, prepared.id)).resolves.toEqual({
        state: 'committed',
        committedAt: expect.any(Number) as number,
      });
      await expect(attempts.commit(prepared)).rejects.toMatchObject(expired);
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
      await expect(attempts.setNoticed(attempt.id, social.id)).rejects.toMatchObject(expired);

      const prepared = { ...attempt, socialVerificationId: social.id, readIdentity };
      await admin.query(
        sql`update account_link_attempts set notice_at = now() where id = ${attempt.id}`
      );
      await expect(attempts.commit(prepared)).rejects.toMatchObject(expired);

      // The code was checked, Google was not; now the other way round
      await admin.query(sql`
        update account_link_attempts
        set code_verified_at = null, social_verified_at = now(), notice_at = now()
        where id = ${attempt.id}
      `);
      await expect(attempts.commit(prepared)).rejects.toMatchObject(expired);
      await expectNothingWritten({ ...prepared, target });
    });

    it('refuses an attempt whose notice never went out', async () => {
      const prepared = await prepare(await createUser());
      await admin.query(
        sql`update account_link_attempts set notice_at = null where id = ${prepared.id}`
      );

      await expect(attempts.commit(prepared)).rejects.toMatchObject(expired);
      await expectNothingWritten(prepared);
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
        attempts.setNoticed(prepared.id, prepared.socialVerificationId)
      ).rejects.toMatchObject(expired);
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

    it('refuses to start with an address that is not the present email', async () => {
      const user = await createUser();

      await expect(start({ ...user, email: 'other@example.test' })).rejects.toMatchObject(expired);
      await expect(start({ id: 'link-nobody', email: user.email })).rejects.toMatchObject(expired);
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

      await expect(attempts.commit(old)).rejects.toMatchObject(expired);
      await expect(countProofs(old)).resolves.toBe(0);
      // Its notice went out, so the row stays, and it is over when its time is over
      await expect(row(old.id)).resolves.toEqual({ email: null, committedAt: null });
      await expect(state(old)).resolves.toBe('open');
      await makeOlder(old.id, '10 minutes');
      await expect(state(old)).resolves.toBe('over');
      await expect(attempts.findOpen(old)).resolves.toMatchObject({ id: present.id });
      await expect(state(elsewhere)).resolves.toBe('open');
    });

    it('has one of two attempts that start at the same moment', async () => {
      for (const _ of rounds) {
        const user = await createUser();
        await Promise.all([start(user), start(user)]);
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
      await expect(attempts.getState(prepared.userId, prepared.id)).rejects.toMatchObject({
        code: 'user.user_not_exist',
        status: 404,
      });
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
      'keeps what the receiver may know until it is acknowledged, also after %s',
      async (age) => {
        const committed = await prepare(await createUser());
        const over = await prepare(await createUser());
        const neverNoticed = await start(await createUser());
        await attempts.commit(committed);
        await makeOlder(committed.id, age);
        await makeOlder(over.id, age);
        await makeOlder(neverNoticed.id, '25 hours');
        await admin.query(sql`
          update account_link_attempts
          set notice_at = created_at, committed_at = created_at + interval '1 minute'
          where id = ${committed.id}
        `);

        await attempts.cleanUp();
        await expect(state(committed)).resolves.toBe('committed');
        await expect(state(over)).resolves.toBe('over');
        await expect(row(neverNoticed.id)).resolves.toBeNull();

        await attempts.acknowledge(committed.userId, committed.id, 'committed');
        await attempts.acknowledge(over.userId, over.id, 'over');
        await setAcknowledged(committed.id, '29 days');
        await setAcknowledged(over.id, '29 days');
        await attempts.cleanUp();
        await expect(state(committed)).resolves.toBe('committed');
        await expect(state(over)).resolves.toBe('over');

        await setAcknowledged(committed.id, '31 days');
        await setAcknowledged(over.id, '31 days');
        await attempts.cleanUp();
        await expect(state(committed)).resolves.toBe('unknown');
        await expect(state(over)).resolves.toBe('unknown');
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

  describe('the answer to the receiver of the notice', () => {
    it('knows open and over, and says over only of a row that is there', async () => {
      const prepared = await prepare(await createUser());

      await expect(state(prepared)).resolves.toBe('open');
      await makeOlder(prepared.id, '10 minutes');
      await expect(state(prepared)).resolves.toBe('over');
    });

    it('gives the same answer for an event that never was, of another user or of another tenant', async () => {
      const user = await createUser();
      const prepared = await prepare(await createUser());
      const elsewhere = generateStandardId();
      const attemptElsewhere = generateStandardId();
      await admin.query(sql`
        insert into users (tenant_id, id) values (${adminTenantId}, ${`link-${elsewhere}`})
      `);
      await admin.query(sql`
        insert into account_link_attempts (
          tenant_id, id, user_id, session_uid, target, code_verification_id, created_at
        ) values (
          ${adminTenantId}, ${attemptElsewhere}, ${`link-${elsewhere}`}, 'session', ${target}, 'code',
          now() - interval '1 hour'
        )
      `);

      for (const id of ['never-there', prepared.id, attemptElsewhere]) {
        await expect(attempts.getState(user.id, id)).resolves.toEqual({ state: 'unknown' });
        await expect(attempts.acknowledge(user.id, id, 'over')).rejects.toMatchObject({
          code: 'user.account_link_event_unknown',
          status: 404,
        });
      }
    });

    it('says in another tenant that it knows no event, never that a user is gone', async () => {
      const pending = await prepare(await createUser());
      const gone = await prepare(await createUser());
      await users.deleteUserById(gone.userId);
      // Its pool would see every row, and still it does not look
      const elsewhere = new AccountLinkAttemptQueries(admin, adminTenantId);

      for (const { userId, id } of [pending, gone, { userId: 'nobody', id: 'never-there' }]) {
        await expect(elsewhere.getState(userId, id)).resolves.toEqual({ state: 'unknown' });
        await expect(elsewhere.acknowledge(userId, id, 'over')).rejects.toMatchObject({
          code: 'user.account_link_event_unknown',
          status: 404,
        });
      }

      // Nothing was changed by that, and the right tenant still gives the right answers
      await expect(acknowledgedAt(pending.id)).resolves.toBeNull();
      await expect(state(pending)).resolves.toBe('open');
      await attempts.commit(pending);
      await expect(state(pending)).resolves.toBe('committed');
      await expect(attempts.getState(gone.userId, gone.id)).rejects.toMatchObject({
        code: 'user.user_not_exist',
        status: 404,
      });
    });

    it('is acknowledged only with the state that it has, a second time too', async () => {
      const mismatch = { code: 'user.account_link_event_state_mismatch', status: 409 };
      const committed = await prepare(await createUser());
      const over = await prepare(await createUser());

      for (const wrong of ['committed', 'over'] as const) {
        await expect(attempts.acknowledge(over.userId, over.id, wrong)).rejects.toMatchObject(
          mismatch
        );
      }
      await attempts.commit(committed);
      await makeOlder(over.id, '10 minutes');
      await expect(
        attempts.acknowledge(committed.userId, committed.id, 'over')
      ).rejects.toMatchObject(mismatch);
      await expect(attempts.acknowledge(over.userId, over.id, 'committed')).rejects.toMatchObject(
        mismatch
      );
      await expect(acknowledgedAt(committed.id)).resolves.toBeNull();
      await expect(acknowledgedAt(over.id)).resolves.toBeNull();

      // The first answer got lost: the same again, and the first time counts
      await attempts.acknowledge(committed.userId, committed.id, 'committed');
      const first = await acknowledgedAt(committed.id);
      expect(first).not.toBeNull();
      await attempts.acknowledge(committed.userId, committed.id, 'committed');
      await expect(acknowledgedAt(committed.id)).resolves.toBe(first);
      await attempts.acknowledge(over.userId, over.id, 'over');
      await expect(acknowledgedAt(over.id)).resolves.not.toBeNull();
    });

    it('never says over while a write is held past the 10 minutes', async () => {
      const prepared = await prepare(await createUser());
      await makeOlder(prepared.id, '9 minutes 59 seconds');

      const { write } = await admin.transaction(async (transaction) => {
        // The write passes its checks and then stands still here
        await transaction.query(
          sql`select 1 from verification_records where id = ${prepared.codeVerificationId} for update`
        );
        const write = Promise.allSettled([attempts.commit(prepared)]);
        await untilSomebodyWaits();
        await pause(1500);

        const asked = Date.now();
        await expect(state(prepared)).rejects.toMatchObject(tryAgain);
        await expect(
          attempts.acknowledge(prepared.userId, prepared.id, 'over')
        ).rejects.toMatchObject(tryAgain);
        expect(Date.now() - asked).toBeLessThan(6000);

        // Not awaited in here: it can only end when this transaction has ended
        return { write };
      });

      await expect(write).resolves.toMatchObject([{ status: 'fulfilled' }]);
      await expect(state(prepared)).resolves.toBe('committed');
    });

    it('never writes after it said over: the time counts when the lock is there', async () => {
      const prepared = await prepare(await createUser());
      await makeOlder(prepared.id, '9 minutes 59 seconds');

      const { write } = await admin.transaction(async (transaction) => {
        await transaction.query(sql`select 1 from users where id = ${prepared.userId} for update`);
        const write = Promise.allSettled([attempts.commit(prepared)]);
        await untilSomebodyWaits();
        await pause(1500);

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
      ['a new attempt', async (_, user) => start(user)],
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
