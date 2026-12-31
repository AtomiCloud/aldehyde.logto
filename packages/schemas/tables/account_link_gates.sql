/* init_order = 1 */

/** AtomiCloud fork: whether an account can be linked now, one row per tenant. The receiver of the link events opens it for a short time after each round in which it settled all of them. No row = closed. */
create table account_link_gates (
  tenant_id varchar(64) not null
    references tenants (id) on update cascade on delete cascade,
  /** The number of the round that was begun last. Only this one can open. */
  last_round bigint not null default 0,
  round_started_at timestamptz,
  /** Every round up to this one is used up: it was given out before the gate was closed. */
  closed_round bigint not null default 0,
  /** Never later than 10 minutes after the start of the round that opened it. */
  open_until timestamptz,
  primary key (tenant_id)
);
