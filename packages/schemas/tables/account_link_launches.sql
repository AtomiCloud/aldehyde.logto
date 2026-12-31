/* init_order = 2 */

/** AtomiCloud fork: one row for each hand-over of a user from the application that starts the account link. The two secrets are stored as SHA-256 only. */
create table account_link_launches (
  tenant_id varchar(64) not null
    references tenants (id) on update cascade on delete cascade,
  id varchar(21) not null,
  /** The user of the application's session. Only the same user can go on with it here. */
  user_id varchar(128) not null
    references users (id) on update cascade on delete cascade,
  /** The connector target to link, such as `google`. */
  target varchar(128) not null,
  /** Of the value that the application gives to the browser: good once, for 2 minutes. */
  launch_hash varchar(64) not null,
  created_at timestamptz not null default(now()),
  /** Set by the first try to hand it in, also by one of another user. */
  redeemed_at timestamptz,
  /** The OIDC session that handed it in. */
  session_uid varchar(128),
  /** Of the value that every request of the page carries, for 10 minutes. Without it nobody goes on. */
  grant_hash varchar(64),
  /** Set by the next try to hand in a value in the same session, and by the link itself. */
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

/* For the cascade from the users table. */
create index account_link_launches__user_id
  on account_link_launches (user_id, tenant_id);

/* The living grants of a session, which end with the next hand-over. */
create index account_link_launches__session_uid
  on account_link_launches (session_uid, tenant_id)
  where session_uid is not null and ended_at is null;
