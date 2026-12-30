import request from 'supertest';

import { MockTenant } from '#src/test-utils/tenant.js';
import { isRecord } from '#src/utils/type.js';

import initApis from './init.js';

/** Every `$ref` in the document, wherever it stands. */
const collectReferences = (value: unknown): string[] => {
  if (Array.isArray(value)) {
    return value.flatMap((item) => collectReferences(item));
  }

  if (!isRecord(value)) {
    return [];
  }

  return Object.entries(value).flatMap(([key, item]) =>
    key === '$ref' && typeof item === 'string' ? [item] : collectReferences(item)
  );
};

const isDefined = (document: unknown, reference: string): boolean =>
  reference.startsWith('#/') &&
  reference
    .slice(2)
    .split('/')
    .map((token) => token.replaceAll('~1', '/').replaceAll('~0', '~'))
    .reduce<unknown>(
      (value, token) => (isRecord(value) && Object.hasOwn(value, token) ? value[token] : undefined),
      document
    ) !== undefined;

/**
 * A path parameter becomes a reference, and only the names of a list get a definition. A new route
 * with a new name of a parameter needs a new entry in that list, or the whole document is invalid.
 */
describe('the descriptions of all mounted APIs', () => {
  const api = request(initApis(new MockTenant()).callback());

  // Each document is made of all routes and their guards, that takes some seconds
  it.each([
    '/swagger.json',
    '/.well-known/management.openapi.json',
    '/.well-known/experience.openapi.json',
    '/.well-known/user.openapi.json',
  ])(
    '%s refers to nothing that it does not define',
    async (path) => {
      const response = await api.get(path);
      expect(response.status).toBe(200);

      const references = [...new Set(collectReferences(response.body))];
      expect(references.length).toBeGreaterThan(0);
      expect(references.filter((reference) => !isDefined(response.body, reference))).toEqual([]);
    },
    60_000
  );
});
