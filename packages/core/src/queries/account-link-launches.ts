/**
 * AtomiCloud fork: the hand-over of a user from the application that starts an account link.
 *
 * The application asks for a value with the token of its own session. The browser hands the value in,
 * once, and gets a grant for it. Every request of the account page carries that grant. So nobody sees
 * or changes an account here that is not the one of the application, whoever is signed in here.
 *
 * Both values are random, and only their SHA-256 is stored. The lock order is user, hand-over,
 * attempt, proofs, gate.
 */
import { createHash, randomBytes } from 'node:crypto';

import { AccountLinkLaunches, Users, type AccountLinkLaunch, type User } from '@logto/schemas';
import { generateStandardId } from '@logto/shared';
import { type Nullable } from '@silverhand/essentials';
import { sql, type CommonQueryMethods } from '@silverhand/slonik';

import { convertToIdentifiers } from '#src/utils/sql.js';

import { isAccountLinkGateOpen } from './account-link-gates.js';

const { table, fields } = convertToIdentifiers(AccountLinkLaunches);
const users = convertToIdentifiers(Users);

const launchLifetime = sql`interval '2 minutes'`;
const grantLifetime = sql`interval '10 minutes'`;
const isGrantInTime = sql`${fields.redeemedAt} > clock_timestamp() - ${grantLifetime}`;

const buildSecret = () => randomBytes(32).toString('base64url');
const hash = (secret: string) => createHash('sha256').update(secret).digest('hex');

type AccountLinkGrantOwner = { userId: string; sessionUid: string };

type RedeemResult =
  | { result: 'granted'; grant: string; expiresAt: number }
  /** The gate is closed. Nothing is wrong with the value, and it is not used up. */
  | { result: 'closed' }
  /** A living value of somebody else than the user of this session. It is used up. */
  | { result: 'other_user' }
  | { result: 'start_again' };

export const lockAccountLinkUser = async (transaction: CommonQueryMethods, id: string) =>
  transaction.maybeOne<Pick<User, 'primaryEmail' | 'identities' | 'customData'>>(sql`
    select ${users.fields.primaryEmail}, ${users.fields.identities}, ${users.fields.customData}
    from ${users.table}
    where ${users.fields.id} = ${id}
    for update
  `);

/**
 * Whether the grant still counts, for a step that writes. Only with the user's row locked. The time is
 * read after the lock: a grant can end, or grow too old, while this waits.
 */
export const lockLivingGrant = async (
  transaction: CommonQueryMethods,
  { id, userId, sessionUid }: AccountLinkGrantOwner & { id: string }
): Promise<boolean> => {
  await transaction.query(sql`
    select 1 from ${table} where ${fields.id} = ${id} for update
  `);

  return transaction.exists(sql`
    select 1 from ${table}
    where ${fields.id} = ${id}
      and ${fields.userId} = ${userId}
      and ${fields.sessionUid} = ${sessionUid}
      and ${fields.endedAt} is null
      and ${isGrantInTime}
  `);
};

/** The link is written, so its grant is used up. */
export const endGrant = async (transaction: CommonQueryMethods, id: string) =>
  transaction.query(sql`
    update ${table} set ${fields.endedAt} = clock_timestamp() where ${fields.id} = ${id}
  `);

export class AccountLinkLaunchQueries {
  constructor(public readonly pool: CommonQueryMethods) {}

  /** The value for the browser. It is in no log and no error, and can not be read again. */
  public readonly create = async (userId: string, target: string): Promise<string> => {
    const launch = buildSecret();

    await this.pool.query(sql`
      delete from ${table}
      where ${fields.id} in (
        select ${fields.id} from ${table}
        where ${fields.createdAt} < clock_timestamp() - interval '1 day'
        for update skip locked
      )
    `);
    await this.pool.query(sql`
      insert into ${table} (
        ${fields.id}, ${fields.userId}, ${fields.target}, ${fields.launchHash}, ${fields.createdAt}
      ) values (
        ${generateStandardId()}, ${userId}, ${target}, ${hash(launch)}, clock_timestamp()
      )
    `);

    return launch;
  };

  /**
   * Hand a value in. Every try ends the grants that this session had before, also a try that is
   * refused: whoever comes with a new value does not go on with an older one. So a refusal is an
   * answer here and never an error, which would take that back.
   */
  public readonly redeem = async ({
    userId,
    sessionUid,
    target,
    launch,
  }: AccountLinkGrantOwner & { target: string; launch: string }): Promise<RedeemResult> =>
    this.pool.transaction(async (transaction) => {
      const user = await lockAccountLinkUser(transaction, userId);

      await transaction.query(sql`
        update ${table}
        set ${fields.endedAt} = clock_timestamp()
        where ${fields.sessionUid} = ${sessionUid} and ${fields.endedAt} is null
      `);

      const found = await transaction.maybeOne<Pick<AccountLinkLaunch, 'id' | 'userId'>>(sql`
        select ${fields.id}, ${fields.userId} from ${table}
        where ${fields.launchHash} = ${hash(launch)} and ${fields.target} = ${target}
        for update
      `);
      // Only now: another one may have handed it in while this waited
      const isUsable =
        found &&
        (await transaction.exists(sql`
          select 1 from ${table}
          where ${fields.id} = ${found.id}
            and ${fields.redeemedAt} is null
            and ${fields.createdAt} > clock_timestamp() - ${launchLifetime}
        `));

      if (!user || !isUsable) {
        return { result: 'start_again' };
      }

      if (!(await isAccountLinkGateOpen(transaction))) {
        return { result: 'closed' };
      }

      if (found.userId !== userId) {
        await transaction.query(sql`
          update ${table} set ${fields.redeemedAt} = clock_timestamp() where ${fields.id} = ${found.id}
        `);

        return { result: 'other_user' };
      }

      const grant = buildSecret();
      const { expiresAt } = await transaction.one<{ expiresAt: number }>(sql`
        update ${table}
        set ${fields.redeemedAt} = clock_timestamp(),
          ${fields.sessionUid} = ${sessionUid},
          ${fields.grantHash} = ${hash(grant)}
        where ${fields.id} = ${found.id}
        returning ${fields.redeemedAt} + ${grantLifetime} as expires_at
      `);

      return { result: 'granted', grant, expiresAt };
    });

  /** The hand-over that exactly this grant belongs to, if it counts for this user in this session. */
  public readonly findIdByGrant = async (
    grant: string,
    { userId, sessionUid }: AccountLinkGrantOwner
  ): Promise<Nullable<string>> =>
    this.pool.maybeOneFirst<string>(sql`
      select ${fields.id} from ${table}
      where ${fields.grantHash} = ${hash(grant)}
        and ${fields.userId} = ${userId}
        and ${fields.sessionUid} = ${sessionUid}
        and ${fields.endedAt} is null
        and ${isGrantInTime}
    `);
}
