/**
 * AtomiCloud fork: one user keeps the social identity that was linked first, also when two sign-ins
 * link at the same moment. Runs only when `USER_IDENTITY_TEST_DB_URL` points to a seeded Postgres
 * database (`fork/harness/one-identity.sh` makes one).
 */
import { defaultTenantId } from '@logto/schemas';
import { createInterceptorsPreset, createPool, sql, type DatabasePool } from '@silverhand/slonik';

import { createUserQueries } from './user.js';

const databaseUrl = process.env.USER_IDENTITY_TEST_DB_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

const identity = (userId: string) => ({ google: { userId, details: { id: userId } } });

describeWithDatabase('a new social identity of a user (Postgres)', () => {
  // eslint-disable-next-line @silverhand/fp/no-let
  let pool: DatabasePool;

  const createUser = async (id: string) =>
    pool.query(
      sql`insert into users (tenant_id, id, name) values (${defaultTenantId}, ${id}, 'before')`
    );
  const read = async (id: string) => createUserQueries(pool).findUserById(id);
  const link = async (id: string, userId: string, name: string) =>
    createUserQueries(pool).updateUserWithNewSocialIdentity(id, identity(userId), { name });

  beforeAll(async () => {
    // eslint-disable-next-line @silverhand/fp/no-mutation
    pool = await createPool(databaseUrl ?? '', { interceptors: createInterceptorsPreset() });
    await pool.query(sql`delete from users where id like 'one-identity-%'`);
  });

  afterAll(async () => {
    await pool.query(sql`delete from users where id like 'one-identity-%'`);
    await pool.end();
  });

  it('links the first one', async () => {
    await createUser('one-identity-1');
    await link('one-identity-1', 'google-a', 'after');
    await expect(read('one-identity-1')).resolves.toMatchObject({
      name: 'after',
      identities: identity('google-a'),
    });
  });

  it('refuses another one and writes nothing of that sign-in', async () => {
    await expect(link('one-identity-1', 'google-b', 'never')).rejects.toMatchObject({
      code: 'user.social_provider_already_linked',
      status: 422,
    });
    await expect(read('one-identity-1')).resolves.toMatchObject({
      name: 'after',
      identities: identity('google-a'),
    });
  });

  it('takes the same one again, and keeps the identities of other providers', async () => {
    await pool.query(
      sql`update users set identities = identities || '{"github":{"userId":"hub"}}'::jsonb where id = 'one-identity-1'`
    );
    await link('one-identity-1', 'google-a', 'again');
    await expect(read('one-identity-1')).resolves.toMatchObject({
      name: 'again',
      identities: { ...identity('google-a'), github: { userId: 'hub' } },
    });
  });

  it('lets exactly one of two sign-ins at the same moment link', async () => {
    for (const round of Array.from({ length: 25 }, (_, index) => index)) {
      const id = `one-identity-race-${round}`;
      // One Google account opens one user: other ones in each round
      const [googleA, googleB] = [`google-a-${round}`, `google-b-${round}`];
      // eslint-disable-next-line no-await-in-loop -- one race after the other
      await createUser(id);
      // eslint-disable-next-line no-await-in-loop
      const results = await Promise.allSettled([
        link(id, googleA, googleA),
        link(id, googleB, googleB),
      ]);
      // eslint-disable-next-line no-await-in-loop
      const { name, identities } = await read(id);

      expect(
        results
          .map(({ status }) => status)
          .slice()
          .sort()
      ).toEqual(['fulfilled', 'rejected']);
      // The name and the identity are of the same sign-in: nothing of the refused one is there
      expect(identities.google?.userId).toBe(name);
      expect(results[name === googleA ? 0 : 1]?.status).toBe('fulfilled');
    }
  });

  it('waits for a link that is being written at this moment, and then refuses', async () => {
    const id = 'one-identity-held';
    await createUser(id);

    const second = await pool.transaction(async (transaction) => {
      await transaction.query(
        sql`update users set identities = ${sql.jsonb(identity('google-held'))}, name = 'first' where id = ${id}`
      );
      const outcome = Promise.allSettled([link(id, 'google-b', 'second')]);

      // Until the second one stands at the lock. Asked on another connection: Postgres keeps
      // `pg_stat_activity` as it was for the rest of a transaction that has read it.
      const isWaiting = async (tries: number): Promise<boolean> => {
        const waiting = await pool.oneFirst<number>(
          sql`select count(*)::int from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`
        );
        if (waiting > 0 || tries === 0) {
          return waiting > 0;
        }
        await new Promise((resolve) => {
          setTimeout(resolve, 20);
        });
        return isWaiting(tries - 1);
      };
      expect(await isWaiting(100)).toBe(true);

      // Not awaited in here: it can only end when this transaction has ended
      return { outcome };
    });

    await expect(second.outcome).resolves.toMatchObject([
      { status: 'rejected', reason: { code: 'user.social_provider_already_linked' } },
    ]);
    await expect(read(id)).resolves.toMatchObject({
      name: 'first',
      identities: identity('google-held'),
    });
  });
});
