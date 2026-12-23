/**
 * AtomiCloud fork patch: replaces an application's `custom_data` ONLY IF it is still what the caller
 * last read, in one statement (compare and replace). Two sessions that both read the same value and
 * both write can no longer overwrite each other: the database lets exactly one of them through.
 * `jsonb` equality ignores the order of keys.
 */
import { type JsonObject } from '@logto/schemas';
import { sql, type CommonQueryMethods } from '@silverhand/slonik';

type ReplaceCustomDataResult =
  | { status: 'replaced'; customData: JsonObject }
  | { status: 'changed' }
  | { status: 'missing' };

export const createApplicationCustomDataQueries = (pool: CommonQueryMethods) => {
  const replaceCustomDataIfUnchanged = async (
    applicationId: string,
    expected: JsonObject,
    customData: JsonObject
  ): Promise<ReplaceCustomDataResult> => {
    const row = await pool.maybeOne<{ customData: JsonObject }>(sql`
      update applications
      set custom_data = ${sql.jsonb(customData)}
      where id = ${applicationId}
        and custom_data = ${sql.jsonb(expected)}
      returning custom_data
    `);

    if (row) {
      return { status: 'replaced', customData: row.customData };
    }

    const exists = await pool.exists(sql`select 1 from applications where id = ${applicationId}`);

    return { status: exists ? 'changed' : 'missing' };
  };

  return { replaceCustomDataIfUnchanged };
};
