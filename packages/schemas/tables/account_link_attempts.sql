/* init_order = 2 */

/** AtomiCloud fork: one row for each attempt of a user to connect a social account in the account center. */
create table account_link_attempts (
  tenant_id varchar(64) not null
    references tenants (id) on update cascade on delete cascade,
  /** The event ID that the notice receiver gets before the link is written. */
  id varchar(21) not null,
  user_id varchar(128) not null
    references users (id) on update cascade on delete cascade,
  /** The OIDC session that started the attempt. No other session can go on with it. */
  session_uid varchar(128) not null,
  /** The connector target to link, such as `google`. */
  target varchar(128) not null,
  /** The address that got the code. Emptied when the attempt is committed or over. Without it no link can be written. */
  email varchar(128),
  code_verification_id varchar(21) not null,
  code_verified_at timestamptz,
  social_verification_id varchar(21),
  social_verified_at timestamptz,
  created_at timestamptz not null default(now()),
  /** Set before the notice is sent. From then on the receiver may know the event, so the row stays until it is acknowledged. */
  notice_at timestamptz,
  /** Set in the transaction that writes the link, so it is there if and only if the link was written. */
  committed_at timestamptz,
  /** Set when the receiver of the notice has stored what became of the attempt. */
  acknowledged_at timestamptz,
  primary key (id),
  constraint account_link_attempts__committed
    check (committed_at is null or (code_verified_at is not null and social_verified_at is not null and notice_at is not null and email is null))
);

/* At most one attempt per user and session that can still be committed. Leads with user_id so the cascade from the users table can use it. */
create unique index account_link_attempts__user_id_session_uid
  on account_link_attempts (user_id, session_uid, tenant_id)
  where email is not null;
