/**
 * AtomiCloud fork: whether an account can be linked now.
 *
 * The receiver of the link events begins a round, settles every event, and then opens the gate with
 * the number of that round. The gate stays open until 10 minutes after the START of the round, by the
 * clock of this database. So links stop by themselves when the receiver is away, and nothing that
 * comes late can open the gate again or keep it open for longer.
 */
import { AccountLinkGates } from '@logto/schemas';
import { type Nullable } from '@silverhand/essentials';
import { sql, type CommonQueryMethods } from '@silverhand/slonik';

import { convertToIdentifiers } from '#src/utils/sql.js';

const { table, fields } = convertToIdentifiers(AccountLinkGates);
const deadline = sql`${fields.roundStartedAt} + interval '10 minutes'`;

/**
 * Inside the transaction of a link as its last lock: a close waits for the link, or the link sees the
 * close. The time is read after the lock.
 */
export const isAccountLinkGateOpen = async (transaction: CommonQueryMethods): Promise<boolean> => {
  await transaction.query(sql`select 1 from ${table} for share`);

  return transaction.exists(sql`
    select 1 from ${table} where ${fields.openUntil} > clock_timestamp()
  `);
};

export class AccountLinkGateQueries {
  constructor(public readonly pool: CommonQueryMethods) {}

  public readonly isOpen = async (): Promise<boolean> =>
    this.pool.exists(sql`
      select 1 from ${table} where ${fields.openUntil} > clock_timestamp()
    `);

  /** The next number. From now on no earlier round can open. */
  public readonly beginRound = async (): Promise<number> =>
    this.pool.oneFirst<number>(sql`
      insert into ${table} (${fields.lastRound}, ${fields.roundStartedAt})
      values (1, clock_timestamp())
      on conflict (tenant_id) do update
      set ${fields.lastRound} = ${table}.${fields.lastRound} + 1,
        ${fields.roundStartedAt} = clock_timestamp()
      returning ${fields.lastRound}
    `);

  /** Until when it is open now. Null, and nothing is changed, if the round does not count any more. */
  public readonly open = async (round: number): Promise<Nullable<number>> =>
    this.pool.maybeOneFirst<number>(sql`
      update ${table}
      set ${fields.openUntil} = ${deadline}
      where ${fields.lastRound} = ${round}
        and ${fields.closedRound} < ${round}
        and ${deadline} > clock_timestamp()
      returning ${fields.openUntil}
    `);

  /** From any round, or none. Uses up every number that was given out, so opening needs a new round. */
  public readonly close = async () =>
    this.pool.query(sql`
      update ${table}
      set ${fields.closedRound} = ${fields.lastRound}, ${fields.openUntil} = null
    `);
}
