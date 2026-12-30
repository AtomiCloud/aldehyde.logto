import { sql, type DatabasePool, type DatabasePoolConnection } from '@silverhand/slonik';

import type { AlterationScript } from '../lib/types/alteration.js';

import { withoutStatementTimeout } from './utils/1792569975-statement-timeout.js';

const indexName = 'users__identities_google_user_id';

/** The index as Postgres describes it, down to the last word. Anything else of that name is not ours. */
const definition =
  "CREATE UNIQUE INDEX users__identities_google_user_id ON public.users USING btree (tenant_id, sha256(decode(replace(((identities -> 'google'::text) ->> 'userId'::text), '\\'::text, '\\\\'::text), 'escape'::text))) WHERE (((identities -> 'google'::text) ->> 'userId'::text) IS NOT NULL)";

/** What we say ourselves. Only these words leave this script. */
class KnownProblem extends Error {}

/** The code of an error of Postgres. Its message and its detail tell of rows, so they stay here. */
const readSqlState = (error: unknown): string => {
  if (typeof error !== 'object' || error === null) {
    return 'unknown';
  }

  if (
    'code' in error &&
    typeof error.code === 'string' &&
    /^(?=.*\d)[\dA-Z]{5}$/.test(error.code)
  ) {
    return error.code;
  }

  return 'originalError' in error ? readSqlState(error.originalError) : 'unknown';
};

const findIndex = async (connection: DatabasePoolConnection) =>
  connection.maybeOne<{ definition?: string; good?: boolean }>(sql`
    select
      pg_get_indexdef(pg_index.indexrelid) as definition,
      indisunique and indisvalid and indisready and indislive as good
    from pg_class
    left join pg_index on pg_index.indexrelid = pg_class.oid
    where pg_class.oid = to_regclass(${indexName})
  `);

const dropIndex = async (connection: DatabasePoolConnection) =>
  connection.query(sql`drop index concurrently if exists users__identities_google_user_id;`);

const buildIndex = async (connection: DatabasePoolConnection) => {
  const present = await findIndex(connection);

  if (present && present.definition !== definition) {
    throw new KnownProblem(
      `There is something of the name ${indexName} that is not ours. Nothing was changed.`
    );
  }

  if (present?.good) {
    return;
  }

  // An earlier build that was stopped left it behind. It refuses writes, and never gets ready.
  if (present) {
    await dropIndex(connection);
  }

  const shared = await connection.oneFirst<number>(sql`
    select count(*)::int from (
      select 1
      from users
      where identities->'google'->>'userId' is not null
      group by tenant_id, identities->'google'->>'userId'
      having count(*) > 1
    ) as shared
  `);

  if (shared > 0) {
    throw new KnownProblem(
      `${shared} Google account(s) are linked to more than one user of a tenant. Resolve them first, then deploy again. No user was changed.`
    );
  }

  await connection.query(sql`
    create unique index concurrently users__identities_google_user_id
      on users (tenant_id, sha256(decode(replace(identities->'google'->>'userId', '\\', '\\\\'), 'escape')))
      where identities->'google'->>'userId' is not null;
  `);

  const made = await findIndex(connection);

  if (!made?.good || made.definition !== definition) {
    throw new KnownProblem(`The index ${indexName} was made, but it is not the one we need.`);
  }
};

/** Whether nothing unfinished of ours is there any more. */
const cleanUp = async (pool: DatabasePool): Promise<boolean> => {
  try {
    await withoutStatementTimeout(pool, async (connection) => {
      const left = await findIndex(connection);

      if (left?.definition === definition && !left.good) {
        await dropIndex(connection);
      }
    });

    return true;
  } catch {
    return false;
  }
};

/**
 * AtomiCloud fork: one Google account opens at most one user of a tenant, whoever writes the link.
 * The index has the SHA-256 of the ID, see `tables/users.sql`.
 *
 * Stops with a number when two users already share a Google account: somebody has to look at them
 * first. A user can still come between the count and the build, so Postgres can refuse the build too.
 * The caller prints an error as it is, so a new one is thrown here, with our own words and at most a
 * code: never an ID, an address or a part of a row.
 *
 * Can be stopped at any moment and run again: the unfinished index of `concurrently`, which goes on
 * refusing writes, is dropped after a failure and before a build. A good one of ours stays.
 */
const alteration: AlterationScript = {
  beforeUp: async (pool) => {
    try {
      await withoutStatementTimeout(pool, buildIndex);
    } catch (error: unknown) {
      const words =
        error instanceof KnownProblem
          ? error.message
          : `The index ${indexName} could not be made (SQLSTATE ${readSqlState(error)}).`;

      throw new Error(
        (await cleanUp(pool))
          ? words
          : `${words} The index ${indexName} may be there unfinished and refuse writes: deploy again, or drop it.`
      );
    }
  },
  up: async () => {
    /** `concurrently` cannot run inside a transaction. */
  },
  beforeDown: async (pool) => {
    await withoutStatementTimeout(pool, async (connection) => {
      await dropIndex(connection);
    });
  },
  down: async () => {
    /** `concurrently` cannot run inside a transaction. */
  },
};

export default alteration;
