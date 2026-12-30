/* eslint-disable max-lines -- everything that decides about an attempt, in one place */
/**
 * AtomiCloud fork: the attempts of a user to connect a social account in the account center.
 *
 * Two rules hold everything together:
 *
 * - Whatever decides about an attempt locks the user's row FIRST, and reads the attempt in a later
 *   statement. So the steps never overlap for one user, and never wait for each other in a circle:
 *   the order is user, attempt, proofs everywhere. A new proof and a deleted user lock the user too.
 * - Time is read with `clock_timestamp()`, never with `now()`. `now()` is the start of the
 *   transaction: a write that waited for the lock would still see the time of before.
 *
 * `email` is there as long as the attempt can be committed: the write compares it with the email of
 * the user, so an attempt without it is ended for good. The row itself stays: the receiver of the
 * notice may ask for it as long as it has not acknowledged the answer.
 */
import {
  AccountLinkAttempts,
  Users,
  VerificationRecords,
  type AccountLinkAttempt,
  type Identity,
  type JsonObject,
  type User,
} from '@logto/schemas';
import { trySafe, type Nullable } from '@silverhand/essentials';
import { sql, type CommonQueryMethods } from '@silverhand/slonik';

import { buildUpdateWhereWithPool } from '#src/database/update-where.js';
import {
  buildAccountLinkEventStateError,
  buildAccountLinkEventUnknownError,
  buildAccountLinkExpiredError,
  buildAccountLinkTryAgainError,
} from '#src/errors/RequestError/account-link.js';
import RequestError from '#src/errors/RequestError/index.js';
import { buildProviderAlreadyLinkedError } from '#src/errors/RequestError/provider-already-linked.js';
import { isAccountLinkTenant } from '#src/utils/account-link-config.js';
import assertThat from '#src/utils/assert-that.js';
import { convertToIdentifiers } from '#src/utils/sql.js';

const { table, fields } = convertToIdentifiers(AccountLinkAttempts);
const users = convertToIdentifiers(Users);
const records = convertToIdentifiers(VerificationRecords);

const lifetime = sql`interval '10 minutes'`;
const isInTime = sql`${fields.createdAt} > clock_timestamp() - ${lifetime}`;
const isOpen = sql`${fields.committedAt} is null and ${fields.email} is not null and ${isInTime}`;

/** The proof that one step of the attempt made, as it is stored in `verification_records`. */
type ProofRecord = { id: string; data: JsonObject };
type ProofIds = Pick<AccountLinkAttempt, 'codeVerificationId' | 'socialVerificationId'>;
type LockedUser = Pick<User, 'primaryEmail' | 'identities' | 'customData'>;
type AttemptOwner = Pick<AccountLinkAttempt, 'userId' | 'sessionUid' | 'target'>;

type AccountLinkState =
  | { state: 'committed'; committedAt: number }
  | { state: 'open' }
  | { state: 'over' }
  /** There is no such attempt of this user in this tenant. No proof of anything. */
  | { state: 'unknown' };

const lockUser = async (transaction: CommonQueryMethods, id: string) =>
  transaction.maybeOne<LockedUser>(sql`
    select ${users.fields.primaryEmail}, ${users.fields.identities}, ${users.fields.customData}
    from ${users.table}
    where ${users.fields.id} = ${id}
    for update
  `);

const insertRecord = async (
  transaction: CommonQueryMethods,
  userId: string,
  { id, data }: ProofRecord
) =>
  transaction.query(sql`
    insert into ${records.table} (
      ${records.fields.id}, ${records.fields.userId}, ${records.fields.data}, ${records.fields.expiresAt}
    ) values (${id}, ${userId}, ${JSON.stringify(data)}::jsonb, clock_timestamp() + ${lifetime})
  `);

const updateRecord = async (transaction: CommonQueryMethods, { id, data }: ProofRecord) =>
  transaction.query(sql`
    update ${records.table}
    set ${records.fields.data} = ${JSON.stringify(data)}::jsonb
    where ${records.fields.id} = ${id}
  `);

const deleteRecords = async (
  transaction: CommonQueryMethods,
  attempts: readonly ProofIds[],
  { skipLocked = false } = {}
) => {
  const ids = attempts.flatMap(({ codeVerificationId, socialVerificationId }) =>
    socialVerificationId ? [codeVerificationId, socialVerificationId] : [codeVerificationId]
  );

  if (ids.length === 0) {
    return [];
  }

  return transaction.any<ProofRecord>(sql`
    delete from ${records.table}
    where ${records.fields.id} in (
      select ${records.fields.id} from ${records.table}
      where ${records.fields.id} in (${sql.join(ids, sql`, `)})
      for update ${skipLocked ? sql`skip locked` : sql``}
    )
    returning ${records.fields.id}, ${records.fields.data}
  `);
};

/** Only with the user's row locked, see {@link AccountLinkAttemptQueries.getState}. */
const readState = async (
  transaction: CommonQueryMethods,
  userId: string,
  id: string
): Promise<AccountLinkState> => {
  const attempt = await transaction.maybeOne<{ committedAt: Nullable<number>; isInTime: boolean }>(
    sql`
      select ${fields.committedAt}, (${isInTime}) as is_in_time
      from ${table}
      where ${fields.id} = ${id} and ${fields.userId} = ${userId}
    `
  );

  if (!attempt) {
    return { state: 'unknown' };
  }

  if (attempt.committedAt) {
    return { state: 'committed', committedAt: attempt.committedAt };
  }

  return { state: attempt.isInTime ? 'open' : 'over' };
};

const isLockTimeout = (error: unknown) =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === '55P03';

export class AccountLinkAttemptQueries {
  constructor(
    public readonly pool: CommonQueryMethods,
    public readonly tenantId: string
  ) {}

  /**
   * Start an attempt with the code that was just sent. A user has at most one attempt per session
   * that can still be committed: an earlier one ends here, together with its proofs.
   *
   * @throws {RequestError} if the address that got the code is not the user's email any more.
   */
  public readonly start = async ({
    id,
    userId,
    sessionUid,
    target,
    email,
    codeRecord,
  }: AttemptOwner & { id: string; email: string; codeRecord: ProofRecord }) =>
    this.pool.transaction(async (transaction) => {
      const user = await lockUser(transaction, userId);

      assertThat(user?.primaryEmail === email, buildAccountLinkExpiredError());

      const ended = await transaction.any<ProofIds>(sql`
        update ${table}
        set ${fields.email} = null
        where ${fields.userId} = ${userId}
          and ${fields.sessionUid} = ${sessionUid}
          and ${fields.email} is not null
        returning ${fields.codeVerificationId}, ${fields.socialVerificationId}
      `);
      await deleteRecords(transaction, ended);
      await insertRecord(transaction, userId, codeRecord);

      return transaction.one<AccountLinkAttempt>(sql`
        insert into ${table} (
          ${fields.id}, ${fields.userId}, ${fields.sessionUid}, ${fields.target}, ${fields.email},
          ${fields.codeVerificationId}, ${fields.createdAt}
        ) values (
          ${id}, ${userId}, ${sessionUid}, ${target}, ${email}, ${codeRecord.id}, clock_timestamp()
        )
        returning *
      `);
    });

  /** The attempt that this user can go on with in this session. */
  public readonly findOpen = async ({ userId, sessionUid, target }: AttemptOwner) =>
    this.pool.maybeOne<AccountLinkAttempt>(sql`
      select * from ${table}
      where ${fields.userId} = ${userId}
        and ${fields.sessionUid} = ${sessionUid}
        and ${fields.target} = ${target}
        and ${isOpen}
    `);

  /** Note that the code of the attempt was given back, once. */
  public readonly setCodeVerified = async (
    attemptId: string,
    userId: string,
    record: ProofRecord
  ) =>
    this.pool.transaction(async (transaction) => {
      await lockUser(transaction, userId);
      const { rowCount } = await transaction.query(sql`
        update ${table}
        set ${fields.codeVerifiedAt} = clock_timestamp()
        where ${fields.id} = ${attemptId}
          and ${fields.userId} = ${userId}
          and ${fields.codeVerificationId} = ${record.id}
          and ${fields.codeVerifiedAt} is null
          and ${isOpen}
      `);
      assertThat(rowCount === 1, buildAccountLinkExpiredError());
      await updateRecord(transaction, record);
    });

  /** Send the user to the provider: only with the code of the same attempt. Replaces an earlier try. */
  public readonly startSocial = async (attemptId: string, userId: string, record: ProofRecord) =>
    this.pool.transaction(async (transaction) => {
      await lockUser(transaction, userId);

      const attempt = await transaction.maybeOne<ProofIds>(sql`
        select ${fields.codeVerificationId}, ${fields.socialVerificationId}
        from ${table}
        where ${fields.id} = ${attemptId}
          and ${fields.userId} = ${userId}
          and ${fields.codeVerifiedAt} is not null
          and ${isOpen}
        for update
      `);
      assertThat(attempt, buildAccountLinkExpiredError());

      if (attempt.socialVerificationId) {
        await transaction.query(sql`
          delete from ${records.table} where ${records.fields.id} = ${attempt.socialVerificationId}
        `);
      }

      await insertRecord(transaction, userId, record);
      await transaction.query(sql`
        update ${table}
        set ${fields.socialVerificationId} = ${record.id}, ${fields.socialVerifiedAt} = null
        where ${fields.id} = ${attemptId}
      `);
    });

  /** Note that the provider said who it is, once. */
  public readonly setSocialVerified = async (
    attemptId: string,
    userId: string,
    record: ProofRecord
  ) =>
    this.pool.transaction(async (transaction) => {
      await lockUser(transaction, userId);
      const { rowCount } = await transaction.query(sql`
        update ${table}
        set ${fields.socialVerifiedAt} = clock_timestamp()
        where ${fields.id} = ${attemptId}
          and ${fields.userId} = ${userId}
          and ${fields.socialVerificationId} = ${record.id}
          and ${fields.codeVerifiedAt} is not null
          and ${fields.socialVerifiedAt} is null
          and ${isOpen}
      `);
      assertThat(rowCount === 1, buildAccountLinkExpiredError());
      await updateRecord(transaction, record);
    });

  /**
   * Note that the receiver of the notice may know this attempt from now on. Committed before the
   * notice goes out, and needed by the write. A second request for the same attempt keeps it.
   */
  public readonly setNoticed = async (id: string, socialVerificationId: string) => {
    const { rowCount } = await this.pool.query(sql`
      update ${table}
      set ${fields.noticeAt} = coalesce(${fields.noticeAt}, clock_timestamp())
      where ${fields.id} = ${id}
        and ${fields.socialVerificationId} = ${socialVerificationId}
        and ${fields.codeVerifiedAt} is not null
        and ${fields.socialVerifiedAt} is not null
        and ${isOpen}
    `);
    assertThat(rowCount === 1, buildAccountLinkExpiredError());
  };

  /**
   * Write the link: all of it or nothing.
   *
   * The two proofs are used up here, and the social account is read from the proof that this very
   * transaction deleted (`readIdentity`), not from an earlier read. A social account of another user
   * is stopped by the unique index `users__identities_google_user_id`.
   */
  public readonly commit = async ({
    id,
    userId,
    sessionUid,
    target,
    socialVerificationId,
    readIdentity,
  }: AttemptOwner & {
    id: string;
    socialVerificationId: string;
    readIdentity: (proofs: { code: JsonObject; social: JsonObject; email: string }) => Identity;
  }) =>
    this.pool.transaction(async (transaction) => {
      const user = await lockUser(transaction, userId);
      assertThat(user?.primaryEmail, buildAccountLinkExpiredError());
      assertThat(
        user.customData.testAccount !== true,
        new RequestError({ code: 'auth.forbidden', status: 403 })
      );

      const attempt = await transaction.maybeOne<ProofIds>(sql`
        select ${fields.codeVerificationId}, ${fields.socialVerificationId}
        from ${table}
        where ${fields.id} = ${id}
          and ${fields.userId} = ${userId}
          and ${fields.sessionUid} = ${sessionUid}
          and ${fields.target} = ${target}
          and ${fields.email} = ${user.primaryEmail}
          and ${fields.socialVerificationId} = ${socialVerificationId}
          and ${fields.codeVerifiedAt} is not null
          and ${fields.socialVerifiedAt} is not null
          and ${fields.noticeAt} is not null
          and ${isOpen}
        for update
      `);
      assertThat(attempt, buildAccountLinkExpiredError());
      assertThat(!user.identities[target], buildProviderAlreadyLinkedError(target));

      const proofs = await deleteRecords(transaction, [attempt]);
      const code = proofs.find((proof) => proof.id === attempt.codeVerificationId);
      const social = proofs.find((proof) => proof.id === attempt.socialVerificationId);
      assertThat(code && social, buildAccountLinkExpiredError());

      const identity = readIdentity({
        code: code.data,
        social: social.data,
        email: user.primaryEmail,
      });
      const updatedUser = await buildUpdateWhereWithPool(transaction)(Users, true)({
        set: { identities: { [target]: identity } },
        where: { id: userId },
        jsonbMode: 'merge',
      });

      await transaction.query(sql`
        update ${table}
        set ${fields.committedAt} = clock_timestamp(), ${fields.email} = null
        where ${fields.id} = ${id}
      `);

      return updatedUser;
    });

  /**
   * What became of an attempt, for the receiver of the notice. Waits for a write that is under way:
   * `over` is only said of a row that is there and can not be committed any more.
   *
   * Another tenant knows no event at all, and looks for no user: "the user is gone" is a proof for the
   * receiver, so it only comes from the tenant where the user would be.
   *
   * @throws {RequestError} 404 if the user is gone, 503 if the user's row is not free in 2 seconds.
   */
  public readonly getState = async (userId: string, id: string): Promise<AccountLinkState> =>
    isAccountLinkTenant(this.tenantId)
      ? this.withLockedUser(userId, async (transaction) => readState(transaction, userId, id))
      : { state: 'unknown' };

  /**
   * The receiver of the notice has stored what became of the attempt, so the row may go some day.
   *
   * @throws {RequestError} 409 if the attempt is open or in the other state, 404 if it is unknown.
   */
  public readonly acknowledge = async (userId: string, id: string, state: 'committed' | 'over') => {
    assertThat(isAccountLinkTenant(this.tenantId), buildAccountLinkEventUnknownError());

    return this.withLockedUser(userId, async (transaction) => {
      const present = await readState(transaction, userId, id);
      assertThat(present.state !== 'unknown', buildAccountLinkEventUnknownError());
      assertThat(present.state === state, buildAccountLinkEventStateError());

      await transaction.query(sql`
        update ${table}
        set ${fields.acknowledgedAt} = coalesce(${fields.acknowledgedAt}, clock_timestamp())
        where ${fields.id} = ${id}
      `);
    });
  };

  /**
   * Empty the address and drop the proofs of attempts that are over, and delete what nobody asks for
   * any more: 30 days after the acknowledgement, or after a day when no notice ever went out. All
   * other rows stay as long as the user does. Runs inside the calls that touch an attempt anyway,
   * there is no worker. It locks rows of many users, so it waits for none of them: a row that somebody
   * holds is skipped. A failure never fails the call.
   */
  public readonly cleanUp = async () =>
    trySafe(
      this.pool.transaction(async (transaction) => {
        const over = await transaction.any<ProofIds>(sql`
          update ${table}
          set ${fields.email} = null
          where ${fields.id} in (
            select ${fields.id} from ${table}
            where ${fields.email} is not null and not ${isInTime}
            for update skip locked
          )
          returning ${fields.codeVerificationId}, ${fields.socialVerificationId}
        `);
        // A proof that is skipped here goes when it expires, like every verification record
        await deleteRecords(transaction, over, { skipLocked: true });
        await transaction.query(sql`
          delete from ${table}
          where ${fields.id} in (
            select ${fields.id} from ${table}
            where ${fields.acknowledgedAt} < clock_timestamp() - interval '30 days'
              or (${fields.noticeAt} is null and ${fields.createdAt} < clock_timestamp() - interval '1 day')
            for update skip locked
          )
        `);
      })
    );

  /** Run with the user's row locked, but wait for it no longer than 2 seconds. */
  private readonly withLockedUser = async <T>(
    userId: string,
    run: (transaction: CommonQueryMethods) => Promise<T>
  ): Promise<T> => {
    try {
      return await this.pool.transaction(async (transaction) => {
        await transaction.query(sql`set local lock_timeout = '2s'`);

        const user = await lockUser(transaction, userId);
        assertThat(user, new RequestError({ code: 'user.user_not_exist', status: 404 }));

        return run(transaction);
      });
    } catch (error: unknown) {
      throw isLockTimeout(error) ? buildAccountLinkTryAgainError() : error;
    }
  };
}
/* eslint-enable max-lines */
