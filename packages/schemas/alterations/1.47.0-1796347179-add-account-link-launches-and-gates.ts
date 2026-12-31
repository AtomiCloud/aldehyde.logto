import { sql } from '@silverhand/slonik';

import type { AlterationScript } from '../lib/types/alteration.js';

import { applyTableRls, dropTableRls } from './utils/1704934999-tables.js';

/**
 * The new tables point to users, so writes to users wait until this is done: it waits for its own locks
 * for a moment only, and can be run again.
 *
 * A link that the receiver has not acknowledged stops it, both ways, and nothing is changed. The version
 * before keeps no address with a link, and the present email of the user may be another one than the one
 * that got the code, so nothing could be filled in. On the way back the address would be lost.
 */
const waitShortlyAndRefuseOpenLinks = sql`
  set local lock_timeout = '300ms';
  lock table account_link_attempts in access exclusive mode;
  do $$
  declare
    waiting bigint;
  begin
    select count(*) into waiting from account_link_attempts
    where committed_at is not null and acknowledged_at is null;
    if waiting > 0 then
      raise exception '% account link(s) are not acknowledged yet. Let the receiver store and acknowledge them with the version that wrote them, then run this again. Nothing was changed.', waiting;
    end if;
  end $$;
`;

/**
 * AtomiCloud fork: an account link starts with a hand-over, and only while the gate is open. The
 * receiver reads the links that were written, so the address that got the code stays with the link
 * until the receiver has it.
 *
 * For the timestamp see `1796347177`.
 */
const alteration: AlterationScript = {
  up: async (pool) => {
    await pool.query(waitShortlyAndRefuseOpenLinks);
    await pool.query(sql`
      create table account_link_launches (
        tenant_id varchar(64) not null
          references tenants (id) on update cascade on delete cascade,
        id varchar(21) not null,
        user_id varchar(128) not null
          references users (id) on update cascade on delete cascade,
        target varchar(128) not null,
        launch_hash varchar(64) not null,
        created_at timestamptz not null default(now()),
        redeemed_at timestamptz,
        session_uid varchar(128),
        grant_hash varchar(64),
        ended_at timestamptz,
        primary key (id),
        constraint account_link_launches__launch_hash
          unique (launch_hash),
        constraint account_link_launches__grant_hash
          unique (grant_hash),
        constraint account_link_launches__redeemed
          check (redeemed_at is not null or (session_uid is null and grant_hash is null and ended_at is null)),
        constraint account_link_launches__grant
          check ((grant_hash is null) = (session_uid is null))
      );

      create index account_link_launches__user_id
        on account_link_launches (user_id, tenant_id);

      create index account_link_launches__session_uid
        on account_link_launches (session_uid, tenant_id)
        where session_uid is not null and ended_at is null;

      create table account_link_gates (
        tenant_id varchar(64) not null
          references tenants (id) on update cascade on delete cascade,
        last_round bigint not null default 0,
        round_started_at timestamptz,
        closed_round bigint not null default 0,
        open_until timestamptz,
        primary key (tenant_id)
      );
    `);
    await applyTableRls(pool, 'account_link_launches');
    await applyTableRls(pool, 'account_link_gates');

    // No hand-over started an attempt of before, so nobody can go on with it
    await pool.query(sql`
      delete from account_link_attempts where committed_at is null;
      alter table account_link_attempts
        add column launch_id varchar(21),
        add column notice_email varchar(128),
        drop constraint account_link_attempts__committed,
        drop column notice_at;
      alter table account_link_attempts
        add constraint account_link_attempts__committed
          check (committed_at is null or (code_verified_at is not null and social_verified_at is not null and email is null)),
        add constraint account_link_attempts__notice_email
          check ((notice_email is not null) = (committed_at is not null and acknowledged_at is null));

      create index account_link_attempts__events
        on account_link_attempts (tenant_id, committed_at, id)
        where committed_at is not null and acknowledged_at is null;
    `);
  },
  down: async (pool) => {
    await pool.query(waitShortlyAndRefuseOpenLinks);
    await pool.query(sql`
      drop index account_link_attempts__events;
      alter table account_link_attempts
        drop constraint account_link_attempts__notice_email,
        drop constraint account_link_attempts__committed,
        add column notice_at timestamptz,
        drop column notice_email,
        drop column launch_id;
      update account_link_attempts set notice_at = committed_at where committed_at is not null;
      alter table account_link_attempts
        add constraint account_link_attempts__committed
          check (committed_at is null or (code_verified_at is not null and social_verified_at is not null and notice_at is not null and email is null));
    `);

    await dropTableRls(pool, 'account_link_gates');
    await dropTableRls(pool, 'account_link_launches');
    await pool.query(sql`
      drop table account_link_gates;
      drop table account_link_launches;
    `);
  },
};

export default alteration;
