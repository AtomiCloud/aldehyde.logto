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
 * the user, so an attempt without it is ended for good. The write moves it to `notice_email`, for the
 * receiver of the events, which empties it with its acknowledgement. Without one the row stays as long
 * as the user does.
 */
import {
  AccountLinkAttempts,
  Users,
  VerificationRecords,
  type AccountLinkAttempt,
  type Identity,
  type JsonObject,
} from '@logto/schemas';
import { trySafe } from '@silverhand/essentials';
import { sql, type CommonQueryMethods } from '@silverhand/slonik';

import { buildUpdateWhereWithPool } from '#src/database/update-where.js';
import {
  buildAccountLinkEventUnknownError,
  buildAccountLinkExpiredError,
  buildAccountLinkStartAgainError,
  buildAccountLinkTryAgainError,
} from '#src/errors/RequestError/account-link.js';
import RequestError from '#src/errors/RequestError/index.js';
import { buildProviderAlreadyLinkedError } from '#src/errors/RequestError/provider-already-linked.js';
import assertThat from '#src/utils/assert-that.js';
import { isOneMailbox } from '#src/utils/one-mailbox.js';
import { convertToIdentifiers } from '#src/utils/sql.js';

import { isAccountLinkGateOpen } from './account-link-gates.js';
import { endGrant, lockAccountLinkUser, lockLivingGrant } from './account-link-launches.js';

const { table, fields } = convertToIdentifiers(AccountLinkAttempts);
const records = convertToIdentifiers(VerificationRecords);

const lifetime = sql`interval '10 minutes'`;
const isInTime = sql`${fields.createdAt} > clock_timestamp() - ${lifetime}`;
const committedAtText = sql`to_char(${fields.committedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const isOpen = sql`${fields.committedAt} is null and ${fields.email} is not null and ${isInTime}`;

/** The proof that one step of the attempt made, as it is stored in `verification_records`. */
type ProofRecord = { id: string; data: JsonObject };
type ProofIds = Pick<AccountLinkAttempt, 'codeVerificationId' | 'socialVerificationId'>;
/** `launchId` is the hand-over whose grant the request carries, see `account-link-launches.ts`. */
type AttemptOwner = Pick<AccountLinkAttempt, 'userId' | 'sessionUid' | 'target'> & {
  launchId: string;
};

/** A link that was written, for the receiver of the events. */
export type AccountLinkEvent = {
  eventId: string;
  userId: string;
  way: string;
  email: string;
  /** With microseconds: two links can stand in one millisecond, and the next page starts behind it. */
  committedAt: string;
};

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

/** What every step that writes needs first: the user's row, and the grant that the request carries. */
const lockOwner = async (
  transaction: CommonQueryMethods,
  { userId, sessionUid, launchId }: Pick<AttemptOwner, 'userId' | 'sessionUid' | 'launchId'>
) => {
  const user = await lockAccountLinkUser(transaction, userId);
  assertThat(user, buildAccountLinkExpiredError());
  assertThat(
    await lockLivingGrant(transaction, { id: launchId, userId, sessionUid }),
    buildAccountLinkStartAgainError()
  );

  return user;
};

export class AccountLinkAttemptQueries {
  constructor(public readonly pool: CommonQueryMethods) {}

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
    launchId,
    email,
    codeRecord,
  }: AttemptOwner & { id: string; email: string; codeRecord: ProofRecord }) =>
    this.pool.transaction(async (transaction) => {
      const user = await lockOwner(transaction, { userId, sessionUid, launchId });

      assertThat(user.primaryEmail === email, buildAccountLinkExpiredError());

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
          ${fields.codeVerificationId}, ${fields.launchId}, ${fields.createdAt}
        ) values (
          ${id}, ${userId}, ${sessionUid}, ${target}, ${email}, ${codeRecord.id}, ${launchId},
          clock_timestamp()
        )
        returning *
      `);
    });

  /** The attempt that this user can go on with in this session. */
  public readonly findOpen = async ({ userId, sessionUid, target, launchId }: AttemptOwner) =>
    this.pool.maybeOne<AccountLinkAttempt>(sql`
      select * from ${table}
      where ${fields.userId} = ${userId}
        and ${fields.sessionUid} = ${sessionUid}
        and ${fields.target} = ${target}
        and ${fields.launchId} = ${launchId}
        and ${isOpen}
    `);

  /** Note that the code of the attempt was given back, once. */
  public readonly setCodeVerified = async (
    attemptId: string,
    userId: string,
    record: ProofRecord
  ) =>
    this.pool.transaction(async (transaction) => {
      await lockAccountLinkUser(transaction, userId);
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
      await lockAccountLinkUser(transaction, userId);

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
      await lockAccountLinkUser(transaction, userId);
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
    launchId,
    socialVerificationId,
    readIdentity,
  }: AttemptOwner & {
    id: string;
    socialVerificationId: string;
    readIdentity: (proofs: { code: JsonObject; social: JsonObject; email: string }) => Identity;
  }) =>
    this.pool.transaction(async (transaction) => {
      const user = await lockOwner(transaction, { userId, sessionUid, launchId });
      // Here as well: an attempt can be older than this rule, and the event could not be delivered
      assertThat(
        user.primaryEmail && isOneMailbox(user.primaryEmail),
        buildAccountLinkExpiredError()
      );
      assertThat(
        user.customData.testAccount !== true,
        new RequestError({ code: 'auth.forbidden', status: 403 })
      );

      // The session is held twice on purpose: the living grant above is of this session as well. So no
      // test turns red without that line here, and it is not left over.
      const attempt = await transaction.maybeOne<ProofIds>(sql`
        select ${fields.codeVerificationId}, ${fields.socialVerificationId}
        from ${table}
        where ${fields.id} = ${id}
          and ${fields.userId} = ${userId}
          and ${fields.sessionUid} = ${sessionUid}
          and ${fields.target} = ${target}
          and ${fields.launchId} = ${launchId}
          and ${fields.email} = ${user.primaryEmail}
          and ${fields.socialVerificationId} = ${socialVerificationId}
          and ${fields.codeVerifiedAt} is not null
          and ${fields.socialVerifiedAt} is not null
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
        set ${fields.committedAt} = clock_timestamp(),
          ${fields.noticeEmail} = ${fields.email},
          ${fields.email} = null
        where ${fields.id} = ${id}
      `);
      await endGrant(transaction, launchId);
      // The last lock, and nothing but the end of the transaction comes after it
      assertThat(await isAccountLinkGateOpen(transaction), buildAccountLinkTryAgainError());

      return updatedUser;
    });

  /**
   * The links that the receiver of the events has not acknowledged, in one fixed order. The receiver
   * reads all pages from the start each time, so it misses none that is committed late.
   */
  public readonly findEvents = async ({
    after,
    limit,
  }: {
    after?: Pick<AccountLinkEvent, 'committedAt' | 'eventId'>;
    limit: number;
  }) =>
    this.pool.any<AccountLinkEvent>(sql`
      select ${fields.id} as event_id, ${fields.userId}, ${fields.target} as way,
        ${fields.noticeEmail} as email, ${committedAtText} as committed_at
      from ${table}
      where ${fields.committedAt} is not null
        and ${fields.acknowledgedAt} is null
        ${
          after
            ? sql`and (${fields.committedAt}, ${fields.id}) > (${after.committedAt}::timestamptz, ${after.eventId})`
            : sql``
        }
      order by ${fields.committedAt}, ${fields.id}
      limit ${limit}
    `);

  /**
   * The receiver has stored the event. The address goes, and the row may go some day. Again is fine.
   *
   * @throws {RequestError} 404 if there is no such link, also if the user is gone.
   */
  public readonly acknowledge = async (id: string) => {
    const { rowCount } = await this.pool.query(sql`
      update ${table}
      set ${fields.acknowledgedAt} = coalesce(${fields.acknowledgedAt}, clock_timestamp()),
        ${fields.noticeEmail} = null
      where ${fields.id} = ${id} and ${fields.committedAt} is not null
    `);
    assertThat(rowCount === 1, buildAccountLinkEventUnknownError());
  };

  /**
   * Empty the address and drop the proofs of attempts that are over, and delete what nobody asks for
   * any more: 30 days after the acknowledgement, or after a day when no link was written. All other
   * rows stay as long as the user does: a link that nobody acknowledged is never deleted here.
   *
   * Runs inside the calls that touch an attempt anyway, there is no worker. It locks rows of many
   * users, so it waits for none of them: a row that somebody holds is skipped. A failure never fails
   * the call.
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
              or (${fields.committedAt} is null and ${fields.createdAt} < clock_timestamp() - interval '1 day')
            for update skip locked
          )
        `);
      })
    );
}
/* eslint-enable max-lines */
