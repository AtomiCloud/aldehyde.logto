/**
 * AtomiCloud fork patch: reads ONE key of an application's `custom_data`, the loading screen. The
 * rest of `custom_data` (an operator's ledger, secrets, anything) never leaves the database through
 * this query.
 */
import { loadingScreenKey } from '@logto/schemas';
import { sql, type CommonQueryMethods } from '@silverhand/slonik';

export const createLoadingScreenQueries = (pool: CommonQueryMethods) => {
  /** The raw, unchecked value; `undefined` when the app does not exist or has none. */
  const findLoadingScreenByApplicationId = async (applicationId: string): Promise<unknown> => {
    const row = await pool.maybeOne<{ loadingScreen: unknown }>(sql`
      select custom_data -> ${loadingScreenKey} as loading_screen
      from applications
      where id = ${applicationId}
    `);

    return row?.loadingScreen ?? undefined;
  };

  return { findLoadingScreenByApplicationId };
};
