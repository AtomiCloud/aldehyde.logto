import { sql } from '@silverhand/slonik';

import type { AlterationScript } from '../lib/types/alteration.js';

import { withoutStatementTimeout } from './utils/1792569975-statement-timeout.js';

/**
 * AtomiCloud fork: one Google account opens at most one user of a tenant, whoever writes the link.
 *
 * Stops before anything is changed when two users already share a Google account: somebody has to
 * look at them first. The message has a number only, never an ID or an address.
 *
 * Can be stopped at any moment and run again: `concurrently` leaves an invalid index behind when it
 * is stopped, which is dropped first, and a valid one stays.
 */
const alteration: AlterationScript = {
  beforeUp: async (pool) => {
    await withoutStatementTimeout(pool, async (connection) => {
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
        throw new Error(
          `${shared} Google account(s) are linked to more than one user of a tenant. Resolve them first, then deploy again. Nothing was changed.`
        );
      }

      const hasInvalidIndex = await connection.exists(sql`
        select 1 from pg_index
        where indexrelid = to_regclass('users__identities_google_user_id') and not indisvalid
      `);

      if (hasInvalidIndex) {
        await connection.query(
          sql`drop index concurrently if exists users__identities_google_user_id;`
        );
      }

      await connection.query(sql`
        create unique index concurrently if not exists users__identities_google_user_id
          on users (tenant_id, (identities->'google'->>'userId'))
          where identities->'google'->>'userId' is not null;
      `);
    });
  },
  up: async () => {
    /** `concurrently` cannot run inside a transaction. */
  },
  beforeDown: async (pool) => {
    await withoutStatementTimeout(pool, async (connection) => {
      await connection.query(
        sql`drop index concurrently if exists users__identities_google_user_id;`
      );
    });
  },
  down: async () => {
    /** `concurrently` cannot run inside a transaction. */
  },
};

export default alteration;
