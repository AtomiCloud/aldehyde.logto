import { sql } from '@silverhand/slonik';

import type { AlterationScript } from '../lib/types/alteration.js';

import { applyTableRls, dropTableRls } from './utils/1704934999-tables.js';

/**
 * AtomiCloud fork: the attempts to connect a social account in the account center.
 *
 * The timestamp follows the last one of upstream 1.47.0 on purpose. The deployer runs only scripts
 * that are newer than the last one it ran, so with the date of today it would skip every script of
 * the next upstream release that was written before today.
 */
const alteration: AlterationScript = {
  up: async (pool) => {
    await pool.query(sql`
      create table account_link_attempts (
        tenant_id varchar(64) not null
          references tenants (id) on update cascade on delete cascade,
        id varchar(21) not null,
        user_id varchar(128) not null
          references users (id) on update cascade on delete cascade,
        session_uid varchar(128) not null,
        target varchar(128) not null,
        email varchar(128),
        code_verification_id varchar(21) not null,
        code_verified_at timestamptz,
        social_verification_id varchar(21),
        social_verified_at timestamptz,
        created_at timestamptz not null default(now()),
        notice_at timestamptz,
        committed_at timestamptz,
        acknowledged_at timestamptz,
        primary key (id),
        constraint account_link_attempts__committed
          check (committed_at is null or (code_verified_at is not null and social_verified_at is not null and notice_at is not null and email is null))
      );

      create unique index account_link_attempts__user_id_session_uid
        on account_link_attempts (user_id, session_uid, tenant_id)
        where email is not null;
    `);

    await applyTableRls(pool, 'account_link_attempts');
  },
  down: async (pool) => {
    await dropTableRls(pool, 'account_link_attempts');

    await pool.query(sql`
      drop table account_link_attempts;
    `);
  },
};

export default alteration;
