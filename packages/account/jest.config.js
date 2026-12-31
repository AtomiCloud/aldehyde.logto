/** @type {import('jest').Config} */
const config = {
  roots: ['<rootDir>/src'],
  testEnvironment: 'jsdom',
  // The default of 5 seconds is too short for the first test of a file on a busy machine
  testTimeout: 30_000,
  setupFilesAfterEnv: ['<rootDir>/src/jest.setup.ts'],
  collectCoverageFrom: ['**/*.{js,jsx,ts,tsx}'],
  coveragePathIgnorePatterns: ['/node_modules/', '/src/__mocks__/', '/src/include.d/'],
  coverageReporters: ['text-summary', 'lcov'],
  transform: {
    '^.+\\.(t|j)sx?$': '<rootDir>/jest.transform.cjs',
    '\\.(svg)$': 'jest-transformer-svg',
    '\\.(png|webp)$': 'jest-transform-stub',
  },
  moduleNameMapper: {
    // Ensure CSS modules are stubbed before applying path aliases.
    '\\.module\\.(css|sass|scss)$': 'identity-obj-proxy',
    '\\.(css|sass|scss)$': 'identity-obj-proxy',
    '^@ac/([^?]*)(\\?.*)?$': '<rootDir>/src/$1',
    '^@experience/([^?]*)(\\?.*)?$': '<rootDir>/../experience/src/$1',
    '^@/([^?]*)(\\?.*)?$': '<rootDir>/src/$1',
    '^@logto/shared/universal$': '<rootDir>/../shared/lib/universal.js',
    '^@logto/shared/(.*)$': '<rootDir>/../shared/lib/$1',
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },
  transformIgnorePatterns: ['node_modules/(?!(.*(nanoid|jose|ky|@logto|@silverhand))/)'],
};

export default config;
