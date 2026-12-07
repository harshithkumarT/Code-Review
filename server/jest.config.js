/** @type {import('jest').Config} */
export default {
  testEnvironment: 'node',
  transform: {},
  setupFiles: ['<rootDir>/tests/setup/env.js'],
  globalSetup: '<rootDir>/tests/setup/global-setup.js',
  testMatch: ['<rootDir>/tests/**/*.test.js'],
  collectCoverageFrom: ['src/**/*.js', '!src/server.js', '!src/worker.js', '!src/db/migrate.js'],
  coverageThreshold: { global: { lines: 70 } },
  testTimeout: 20_000,
};
