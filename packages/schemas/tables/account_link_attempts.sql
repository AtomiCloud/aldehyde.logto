/* init_order = 2 */

/** AtomiCloud fork: one row for each attempt of a user to connect a social account in the account center. */
create table account_link_attempts (
  tenant_id varchar(64) not null
    references tenants (id) on update cascade on delete cascade,
  /** Also the ID of the event that says that the link was written. */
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
  /** Set in the transaction that writes the link, so it is there if and only if the link was written. The row stays until it is acknowledged. */
  committed_at timestamptz,
  /** Set when the receiver of the events has stored this one. */
  acknowledged_at timestamptz,
  /** The hand-over (`account_link_launches`) whose grant started the attempt. It can be deleted before the attempt. */
  launch_id varchar(21),
  /** The address that got the code, for the receiver of the events. From the link to the acknowledgement. */
  notice_email varchar(128),
  primary key (id),
  constraint account_link_attempts__committed
    check (committed_at is null or (code_verified_at is not null and social_verified_at is not null and email is null)),
  constraint account_link_attempts__notice_email
    check ((notice_email is not null) = (committed_at is not null and acknowledged_at is null))
);

/* At most one attempt per user and session that can still be committed. Leads with user_id so the cascade from the users table can use it. */
create unique index account_link_attempts__user_id_session_uid
  on account_link_attempts (user_id, session_uid, tenant_id)
  where email is not null;

/* What the receiver of the events has not acknowledged yet, in the order it is read. */
create index account_link_attempts__events
  on account_link_attempts (tenant_id, committed_at, id)
  where committed_at is not null and acknowledged_at is null;
