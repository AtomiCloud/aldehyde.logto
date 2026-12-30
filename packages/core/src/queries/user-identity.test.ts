import { Users } from '@logto/schemas';
import { createMockPool, createMockQueryResult, sql } from '@silverhand/slonik';

import { mockUser } from '#src/__mocks__/index.js';
import { convertToIdentifiers } from '#src/utils/sql.js';
import type { QueryType } from '#src/utils/test-utils.js';
import { expectSqlAssert } from '#src/utils/test-utils.js';

const { jest } = import.meta;

const mockQuery: jest.MockedFunction<QueryType> = jest.fn();
const pool = createMockPool({ query: async (sql, values) => mockQuery(sql, values) });

const { createUserQueries } = await import('./user.js');
const { updateUserWithNewSocialIdentity } = createUserQueries(pool);

const { table, fields } = convertToIdentifiers(Users);
const databaseValue = {
  ...mockUser,
  profile: JSON.stringify({}),
  identities: JSON.stringify(mockUser.identities),
  customData: JSON.stringify(mockUser.customData),
  logtoConfig: JSON.stringify(mockUser.logtoConfig),
  mfaVerifications: JSON.stringify(mockUser.mfaVerifications),
};
const google = (userId: string) => ({ google: { userId, details: {} } });

/** The first statement: the row of the user, locked. */
const expectLockedRead = (identities: Record<string, unknown>) => {
  const expectSql = sql`
    select ${fields.identities}
    from ${table}
    where ${fields.id} = $1
    for update
  `;

  mockQuery.mockImplementationOnce(async (sql, values) => {
    expectSqlAssert(sql, expectSql.sql);
    expect(values).toEqual(['foo']);

    // The driver parses jsonb, the mock does not: an object, as the query gets it
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- not in the types of the mock
    return createMockQueryResult([{ identities } as never]);
  });
};

describe('updateUserWithNewSocialIdentity', () => {
  afterEach(() => {
    mockQuery.mockReset();
  });

  it.each([
    ['the first one', {}],
    ['the linked one again', google('a')],
    ['one beside another provider', { github: { userId: 'hub' } }],
  ])('locks the row, then writes %s', async (_, linked) => {
    expectLockedRead(linked);
    mockQuery.mockImplementationOnce(async (sql, values) => {
      expect(sql).toMatch(/^\s*update "users"/);
      expect(values).toEqual(['Joe', JSON.stringify(google('a')), 'foo']);

      return createMockQueryResult([databaseValue]);
    });

    await expect(
      updateUserWithNewSocialIdentity('foo', google('a'), { name: 'Joe' })
    ).resolves.toEqual(databaseValue);
    expect(mockQuery).toHaveBeenCalledTimes(2);
  });

  it('refuses another identity of the same provider and writes nothing', async () => {
    expectLockedRead(google('a'));

    await expect(
      updateUserWithNewSocialIdentity('foo', google('b'), { name: 'Joe' })
    ).rejects.toMatchObject({ code: 'user.social_provider_already_linked', status: 422 });
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });
});
